package fr.maif.daikoku.controllers

import cats.implicits.catsSyntaxOptionId
import com.dimafeng.testcontainers.GenericContainer.FileSystemBind
import com.dimafeng.testcontainers.{ForAllTestContainer, GenericContainer}
import fr.maif.daikoku.domain.*
import fr.maif.daikoku.login.{AuthProvider, LdapConfig}
import fr.maif.daikoku.testUtils.DaikokuSpecHelper
import fr.maif.daikoku.utils.Cypher.encrypt
import org.joda.time.DateTime
import org.mindrot.jbcrypt.BCrypt
import org.scalatest.concurrent.IntegrationPatience
import org.scalatest.time.SpanSugar.convertIntToGrainOfTime
import org.scalatestplus.play.PlaySpec
import org.testcontainers.containers.BindMode
import play.api.libs.json.Json
import play.api.libs.ws.DefaultBodyWritables.writeableOf_urlEncodedForm
import play.api.libs.ws.WSResponse

import java.util.Base64
import scala.concurrent.Await

class LoginControllerSpec()
    extends PlaySpec
    with DaikokuSpecHelper
    with IntegrationPatience
    with ForAllTestContainer {

  val pwd: String = System.getProperty("user.dir")
  override val container: GenericContainer = GenericContainer(
    "osixia/openldap:1.5.0",
    exposedPorts = Seq(389),
    env = Map(
      "LDAP_BASE_DN" -> "dc=dundermifflin,dc=com",
      "LDAP_ORGANISATION" -> "Dunder Mifflin Organization",
      "LDAP_DOMAIN" -> "dundermifflin.com",
      "LDAP_ADMIN_PASSWORD" -> "adminpassword",
      "LDAP_TLS" -> "false"
    ),
    command = Seq("--copy-service"),
    fileSystemBind = Seq(
      FileSystemBind(
        s"$pwd/javascript/tests/config/ldap/bootstrap.ldif",
        "/container/service/slapd/assets/config/bootstrap/ldif/custom/50-bootstrap.ldif",
        BindMode.READ_ONLY
      )
    )
  )

  lazy val authProviderSettings = LdapConfig(
    serverUrls = Seq(
      s"ldap://localhost:${container.mappedPort(389)}"
    ),
    searchBase = "dc=dundermifflin,dc=com",
    userBase = "ou=scranton".some,
    groupFilter = "cn=employees".some,
    adminGroupFilter = "cn=managers".some,
    adminUsername = "cn=admin,dc=dundermifflin,dc=com".some,
    adminPassword = "adminpassword".some,
    nameFields = Seq("cn")
  ).asJson

  private def localLogin(username: String, password: String): WSResponse = {
    val credentials =
      s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}"
    val adminApiHeader =
      s"Basic ${Base64.getEncoder.encodeToString(credentials.getBytes())}"

    Await.result(
      daikokuComponents.env.wsClient
        .url(s"http://127.0.0.1:$port/auth/${AuthProvider.Local}/callback")
        .withHttpHeaders(
          "Host" -> tenant.domain,
          "Content-Type" -> "application/x-www-form-urlencoded",
          "Authorization" -> adminApiHeader
        )
        .withFollowRedirects(false)
        .withMethod("POST")
        .withBody(
          Map("username" -> Seq(username), "password" -> Seq(password))
        )(using writeableOf_urlEncodedForm)
        .execute(),
      5.seconds
    )
  }

  "an authProvider Local user" can {
    "try multiple login" in {

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, user, userAdmin),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )
      def getAdminApiHeader(
          keyring: Keyring
      ): Map[String, String] = {
        Map("Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
            s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
          )}")
      }

      val path = s"/auth/${AuthProvider.Local}/callback"
      val baseUrl = "http://127.0.0.1"
      val _headers = Map("Content-Type" -> "application/x-www-form-urlencoded")

      val builder = daikokuComponents.env.wsClient
        .url(s"$baseUrl:$port$path")
        .withHttpHeaders(
          (Map("Host" -> tenant.domain) ++ _headers ++ getAdminApiHeader(
            adminApiKeyring
          )).toSeq*
        )
        .withFollowRedirects(true)
        .withMethod("POST")

      val formData: Option[Map[String, Seq[String]]] = Some(
        Map(
          "username" -> Seq(user.email),
          "password" -> Seq("wrongPassword")
        )
      )

      for (num <- 1 to 3) {
        val t0 = java.lang.System.currentTimeMillis()
        Await.result(
          formData
            .map(b => builder.withBody(b)(using writeableOf_urlEncodedForm))
            .getOrElse(builder)
            .execute(),
          6.seconds
        )
        val t1 = java.lang.System.currentTimeMillis()
        val time = t1 - t0
        val userFetch = Await
          .result(
            daikokuComponents.env.dataStore.userRepo
              .findById(userTeamUserId),
            5.seconds
          )
        userFetch.get.failedLoginAttempts mustBe num
        if (num === 1) {
          time must be > 500L
          time must be < 1800L
        }
        if (num === 2) {
          time must be > 2000L
          time must be < 3000L
        }
        if (num === 3) {
          time must be > 4000L
          time must be < 5000L
        }
      }
    }

    "reset counter after successful login" in {

      val userWithFailures = user.copy(
        failedLoginAttempts = 2,
        lastFailedLogin = Some(DateTime.now().minusMinutes(1))
      )

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, userWithFailures, userAdmin),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val adminApiHeader =
        "Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
            s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
          )}"

      val path = s"/auth/${AuthProvider.Local}/callback"
      val baseUrl = "http://127.0.0.1"

      val resp = Await.result(
        daikokuComponents.env.wsClient
          .url(s"$baseUrl:$port$path")
          .withHttpHeaders(
            (Map(
              "Host" -> tenant.domain,
              "Content-Type" -> "application/x-www-form-urlencoded"
            ) + adminApiHeader).toSeq*
          )
          .withFollowRedirects(false)
          .withMethod("POST")
          .withBody(
            Map(
              "username" -> Seq(user.email),
              "password" -> Seq("password")
            )
          )(using writeableOf_urlEncodedForm)
          .execute(),
        5.seconds
      )

      resp.status mustBe 303

      val userFetch = Await.result(
        daikokuComponents.env.dataStore.userRepo
          .findById(userTeamUserId),
        5.seconds
      )
      userFetch.get.failedLoginAttempts mustBe 0
      userFetch.get.lastFailedLogin mustBe None
    }

    "return an error for an unknown user" in {

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, user, userAdmin),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val adminApiHeader =
        "Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
            s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
          )}"

      val path = s"/auth/${AuthProvider.Local}/callback"
      val baseUrl = "http://127.0.0.1"

      val t0 = java.lang.System.currentTimeMillis()
      val resp = Await.result(
        daikokuComponents.env.wsClient
          .url(s"$baseUrl:$port$path")
          .withHttpHeaders(
            (Map(
              "Host" -> tenant.domain,
              "Content-Type" -> "application/x-www-form-urlencoded"
            ) + adminApiHeader).toSeq*
          )
          .withFollowRedirects(false)
          .withMethod("POST")
          .withBody(
            Map(
              "username" -> Seq("unknown@example.com"),
              "password" -> Seq("anyPassword")
            )
          )(using writeableOf_urlEncodedForm)
          .execute(),
        5.seconds
      )
      val time = java.lang.System.currentTimeMillis() - t0

      resp.status mustBe 400
      time must be > 3000L
    }

    "not increment counter for user without local password" in {

      val userWithoutPassword = user.copy(password = None)

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, userWithoutPassword, userAdmin),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val adminApiHeader =
        "Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
            s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
          )}"

      val path = s"/auth/${AuthProvider.Local}/callback"
      val baseUrl = "http://127.0.0.1"

      Await.result(
        daikokuComponents.env.wsClient
          .url(s"$baseUrl:$port$path")
          .withHttpHeaders(
            (Map(
              "Host" -> tenant.domain,
              "Content-Type" -> "application/x-www-form-urlencoded"
            ) + adminApiHeader).toSeq*
          )
          .withFollowRedirects(false)
          .withMethod("POST")
          .withBody(
            Map(
              "username" -> Seq(user.email),
              "password" -> Seq("anyPassword")
            )
          )(using writeableOf_urlEncodedForm)
          .execute(),
        5.seconds
      )

      val userFetch = Await.result(
        daikokuComponents.env.dataStore.userRepo
          .findById(userTeamUserId),
        5.seconds
      )
      userFetch.get.failedLoginAttempts mustBe 0
    }

    "log in whatever the case of its email" in {
      val stored = user.copy(email = "Bobby@Gmail.com")

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, stored, userAdmin),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      localLogin("bobby@gmail.com", "password").status mustBe 303
    }

    "be found by its exact email before one of another case" in {
      val twin =
        user.copy(id = UserId("user-twin"), email = user.email.toUpperCase)

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(user, twin)
      )

      def idOf(email: String): Option[UserId] =
        Await
          .result(
            daikokuComponents.env.dataStore.userRepo.findByEmail(email),
            5.seconds
          )
          .map(_.id)

      idOf(user.email) mustBe Some(user.id)
      idOf(twin.email) mustBe Some(twin.id)
    }

    "sign up over a user without password once the email is confirmed, keeping its teams" in {
      val catalogUser = user.copy(
        password = None,
        metadata = Map("created_by" -> "remote_catalog=cat-1")
      )
      val personalTeam = Team(
        id = TeamId("team-bobby"),
        tenant = tenant.id,
        `type` = TeamType.Personal,
        name = catalogUser.email,
        description = "",
        users = Set(
          UserWithPermission(catalogUser.id, TeamPermission.Administrator)
        ),
        contact = catalogUser.email
      )
      val confirmingTenant = tenant.copy(
        accountCreationProcess = Seq(
          ValidationStep.Email(
            id = "confirm-email",
            emails = Seq("${form.email}"),
            message = None,
            title = "confirm email"
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(confirmingTenant),
        users = Seq(catalogUser),
        teams = Seq(defaultAdminTeam, personalTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val signup = httpJsonCallWithoutSessionBlocking(
        path = "/account",
        method = "POST",
        body = Json
          .obj(
            "email" -> catalogUser.email,
            "name" -> "Bobby",
            "password" -> "Passw0rd!",
            "confirmPassword" -> "Passw0rd!"
          )
          .some
      )(using confirmingTenant)
      withClue(signup.body) {
        signup.status mustBe 200
      }

      val validator = Await
        .result(
          daikokuComponents.env.dataStore.stepValidatorRepo
            .forTenant(confirmingTenant)
            .findAll(),
          5.seconds
        )
        .head
      val token = encrypt(
        daikokuComponents.env.config.cypherSecret,
        validator.token,
        confirmingTenant
      )
      httpJsonCallWithoutSessionBlocking(
        path = s"/api/account/_validate?token=$token"
      )(using confirmingTenant)

      localLogin(catalogUser.email, "Passw0rd!").status mustBe 303

      val signedUp = Await.result(
        daikokuComponents.env.dataStore.userRepo.findByEmail(catalogUser.email),
        5.seconds
      )
      signedUp.map(_.id) mustBe Some(catalogUser.id)
      signedUp.map(_.name) mustBe Some("Bobby")
      signedUp.flatMap(_.metadata.get("created_by")) mustBe Some(
        "remote_catalog=cat-1"
      )
      Await
        .result(
          daikokuComponents.env.dataStore.teamRepo
            .findPersonalTeamsForAllTenants(catalogUser.id),
          5.seconds
        )
        .map(_.id) mustBe Seq(personalTeam.id)
    }

    "not sign up over a user without password when no step confirms the email" in {
      val catalogUser = user.copy(
        password = None,
        metadata = Map("created_by" -> "remote_catalog=cat-1")
      )
      setupEnvBlocking(
        tenants = Seq(tenant.copy(accountCreationProcess = Seq.empty)),
        users = Seq(catalogUser),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val signup = httpJsonCallWithoutSessionBlocking(
        path = "/account",
        method = "POST",
        body = Json
          .obj(
            "email" -> catalogUser.email,
            "name" -> "Bobby",
            "password" -> "Passw0rd!",
            "confirmPassword" -> "Passw0rd!"
          )
          .some
      )(using tenant)
      signup.status mustBe 409

      val unchanged = Await.result(
        daikokuComponents.env.dataStore.userRepo.findByEmail(catalogUser.email),
        5.seconds
      )
      unchanged.flatMap(_.password) mustBe None
    }

    "be sent to the login page by /logout without a session" in {
      setupEnvBlocking(tenants = Seq(tenant), users = Seq(user))

      val logout = Await.result(
        daikokuComponents.env.wsClient
          .url(s"http://127.0.0.1:$port/logout")
          .withHttpHeaders("Host" -> tenant.domain)
          .withFollowRedirects(false)
          .get(),
        5.seconds
      )

      logout.status mustBe 303
      logout.header("Location") mustBe Some(
        s"/auth/${tenant.authProvider.name}/login"
      )
    }

    "ask for a password reset with a known email" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, user)
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/account/reset",
        method = "POST",
        body = Some(Json.obj("email" -> user.email))
      )(using tenant)

      resp.status mustBe 200
      (resp.json \ "done").as[Boolean] mustBe true

      val passwordResets = Await.result(
        daikokuComponents.env.dataStore.passwordResetRepo.findAll(),
        5.seconds
      )
      passwordResets.map(_.user) mustBe Seq(user.id)
    }

    "ask for a password reset with an unknown email without knowing it" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, user)
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/account/reset",
        method = "POST",
        body = Some(Json.obj("email" -> "unknown@foo.bar"))
      )(using tenant)

      resp.status mustBe 200
      (resp.json \ "done").as[Boolean] mustBe true

      val passwordResets = Await.result(
        daikokuComponents.env.dataStore.passwordResetRepo.findAll(),
        5.seconds
      )
      passwordResets mustBe empty
    }

    "get the same error from an invalid reset link whatever the email" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, user)
      )

      val cypheredId = encrypt(
        daikokuComponents.env.config.cypherSecret,
        "unknown-random-id",
        tenant
      )

      def validatePasswordResetFor(email: String) =
        httpJsonCallWithoutSessionBlocking(
          path = s"/account/reset/validate?id=$cypheredId",
          method = "POST",
          body = Some(
            Json.obj(
              "email" -> email,
              "password" -> "N3wPa$$w0rd",
              "confirmPassword" -> "N3wPa$$w0rd"
            )
          )
        )(using tenant)

      val knownEmailResp = validatePasswordResetFor(user.email)
      val unknownEmailResp = validatePasswordResetFor("unknown@foo.bar")

      knownEmailResp.status mustBe 400
      (knownEmailResp.json \ "error")
        .as[String] mustBe "password.reset.error.invalid"
      unknownEmailResp.status mustBe knownEmailResp.status
      unknownEmailResp.json mustBe knownEmailResp.json
    }
  }

  "an authProvider LDAP user" can {
    "try multiple login" in {

      val userLDAP = User(
        id = userTeamUserId,
        tenants = Set(tenant.id),
        origins = Set(AuthProvider.LDAP),
        name = "Michael Scott",
        email = "michael.scott@dundermifflin.com",
        lastTenant = None,
        password = None,
        defaultLanguage = None
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            authProvider = AuthProvider.LDAP,
            authProviderSettings = authProviderSettings
          )
        ),
        users = Seq(daikokuAdmin, user, userLDAP),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val adminApiHeader =
        "Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
            s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
          )}"

      val path = s"/auth/${AuthProvider.LDAP}/callback"
      val baseUrl = "http://127.0.0.1"

      val builder = daikokuComponents.env.wsClient
        .url(s"$baseUrl:$port$path")
        .withHttpHeaders(
          (Map(
            "Host" -> tenant.domain,
            "Content-Type" -> "application/x-www-form-urlencoded"
          ) + adminApiHeader).toSeq*
        )
        .withFollowRedirects(true)
        .withMethod("POST")

      val formData: Option[Map[String, Seq[String]]] = Some(
        Map(
          "username" -> Seq(userLDAP.email),
          "password" -> Seq("wrongPassword")
        )
      )

      for (num <- 1 to 3) {
        val t0 = java.lang.System.currentTimeMillis()
        Await.result(
          formData
            .map(b => builder.withBody(b)(using writeableOf_urlEncodedForm))
            .getOrElse(builder)
            .execute(),
          6.seconds
        )
        val t1 = java.lang.System.currentTimeMillis()
        val time = t1 - t0
        val userFetch = Await
          .result(
            daikokuComponents.env.dataStore.userRepo
              .findById(userTeamUserId),
            5.seconds
          )
        userFetch.get.failedLoginAttempts mustBe num
        if (num === 1) {
          time must be > 1000L
          time must be < 2000L
        }
        if (num === 2) {
          time must be > 2000L
          time must be < 3000L
        }
        if (num === 3) {
          time must be > 4000L
          time must be < 5000L
        }
      }
    }

    "reset counter after successful LDAP login" in {

      val userLDAPWithFailures = User(
        id = userTeamUserId,
        tenants = Set(tenant.id),
        origins = Set(AuthProvider.LDAP),
        name = "Michael Scott",
        email = "michael.scott@dundermifflin.com",
        lastTenant = None,
        password = None,
        defaultLanguage = None,
        failedLoginAttempts = 2,
        lastFailedLogin = Some(DateTime.now().minusMinutes(1))
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            authProvider = AuthProvider.LDAP,
            authProviderSettings = authProviderSettings
          )
        ),
        users = Seq(daikokuAdmin, user, userLDAPWithFailures),
        teams = Seq(defaultAdminTeam),
        keyrings = Seq(adminApiKeyring),
        subscriptions = Seq(adminApiSubscription)
      )

      val adminApiHeader =
        "Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
            s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
          )}"

      val resp = Await.result(
        daikokuComponents.env.wsClient
          .url(s"http://127.0.0.1:$port/auth/${AuthProvider.LDAP}/callback")
          .withHttpHeaders(
            (Map(
              "Host" -> tenant.domain,
              "Content-Type" -> "application/x-www-form-urlencoded"
            ) + adminApiHeader).toSeq*
          )
          .withFollowRedirects(false)
          .withMethod("POST")
          .withBody(
            Map(
              "username" -> Seq(userLDAPWithFailures.email),
              "password" -> Seq("password")
            )
          )(using writeableOf_urlEncodedForm)
          .execute(),
        5.seconds
      )

      resp.status mustBe 303

      val userFetch = Await.result(
        daikokuComponents.env.dataStore.userRepo
          .findById(userTeamUserId),
        5.seconds
      )
      userFetch.get.failedLoginAttempts mustBe 0
      userFetch.get.lastFailedLogin mustBe None
    }
  }

  "a tenant without Local auth provider" should {
    val tenantWithLdapAuth = tenant.copy(authProvider = AuthProvider.LDAP)

    "refuse an account creation" in {
      setupEnvBlocking(
        tenants = Seq(tenantWithLdapAuth),
        users = Seq(daikokuAdmin)
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/account",
        method = "POST",
        body = Some(
          Json.obj(
            "name" -> "Robert",
            "email" -> "robert@foo.bar",
            "password" -> "Pa$$w0rd",
            "confirmPassword" -> "Pa$$w0rd"
          )
        )
      )(using tenantWithLdapAuth)

      resp.status mustBe 403

      val accountCreations = Await.result(
        daikokuComponents.env.dataStore.accountCreationRepo.findAll(),
        5.seconds
      )
      accountCreations mustBe empty
    }

    "refuse an account creation validation" in {
      val accountCreation = AccountCreation(
        id = DemandId("account-creation"),
        randomId = "account-creation-random-id",
        email = "robert@foo.bar",
        name = "Robert",
        avatar = User.DEFAULT_IMAGE,
        password = BCrypt.hashpw("Pa$$w0rd", BCrypt.gensalt()),
        creationDate = DateTime.now(),
        validUntil = DateTime.now().plusMinutes(15),
        steps = Seq.empty,
        value = Json.obj(),
        fromTenant = tenantWithLdapAuth.id
      )

      setupEnvBlocking(
        tenants = Seq(tenantWithLdapAuth),
        users = Seq(daikokuAdmin),
        creations = Seq(accountCreation)
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = s"/account/validate?id=${accountCreation.randomId}"
      )(using tenantWithLdapAuth)

      resp.status mustBe 403

      val createdUser = Await.result(
        daikokuComponents.env.dataStore.userRepo
          .findByEmail(accountCreation.email),
        5.seconds
      )
      createdUser mustBe None
    }

    "refuse a password reset request" in {
      setupEnvBlocking(
        tenants = Seq(tenantWithLdapAuth),
        users = Seq(daikokuAdmin, user)
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/account/reset",
        method = "POST",
        body = Some(Json.obj("email" -> user.email))
      )(using tenantWithLdapAuth)

      resp.status mustBe 403

      val passwordResets = Await.result(
        daikokuComponents.env.dataStore.passwordResetRepo.findAll(),
        5.seconds
      )
      passwordResets mustBe empty
    }

    "refuse a password reset validation" in {
      val passwordReset = PasswordReset(
        id = DatastoreId("password-reset"),
        randomId = "password-reset-random-id",
        email = user.email,
        password = "",
        user = user.id,
        creationDate = DateTime.now(),
        validUntil = DateTime.now().plusMinutes(15)
      )

      setupEnvBlocking(
        tenants = Seq(tenantWithLdapAuth),
        users = Seq(daikokuAdmin, user),
        resets = Seq(passwordReset)
      )

      val cypheredId = encrypt(
        daikokuComponents.env.config.cypherSecret,
        passwordReset.randomId,
        tenantWithLdapAuth
      )
      val resp = httpJsonCallWithoutSessionBlocking(
        path = s"/account/reset/validate?id=$cypheredId",
        method = "POST",
        body = Some(
          Json.obj(
            "email" -> user.email,
            "password" -> "N3wPa$$w0rd",
            "confirmPassword" -> "N3wPa$$w0rd"
          )
        )
      )(using tenantWithLdapAuth)

      resp.status mustBe 403

      val userAfterValidation = Await.result(
        daikokuComponents.env.dataStore.userRepo.findById(user.id),
        5.seconds
      )
      userAfterValidation.flatMap(_.password) mustBe user.password
    }
  }
}
