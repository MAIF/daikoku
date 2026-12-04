package fr.maif.daikoku.controllers

import ch.qos.logback.classic.{Level, Logger}
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import com.dimafeng.testcontainers.{ForAllTestContainer, GenericContainer}
import fr.maif.daikoku.login.{AuthProvider, OAuth2Config}
import fr.maif.daikoku.testUtils.DaikokuSpecHelper
import org.jsoup.Jsoup
import org.scalatest.concurrent.IntegrationPatience
import org.scalatestplus.play.PlaySpec
import org.slf4j.LoggerFactory
import org.testcontainers.containers.wait.strategy.Wait

import java.net.{CookieManager, URI, URLEncoder}
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.nio.charset.StandardCharsets.UTF_8
import scala.concurrent.Await
import scala.concurrent.duration.*
import scala.jdk.CollectionConverters.*

class OidcLoginSpec
    extends PlaySpec
    with DaikokuSpecHelper
    with IntegrationPatience
    with ForAllTestContainer {

  private val callbackUrl = "http://localhost:13200/auth/oauth2/callback"

  override val container: GenericContainer = GenericContainer(
    "ghcr.io/xdev-software/oidc-server-mock:1.0.4",
    exposedPorts = Seq(8080),
    env = Map(
      "ASPNETCORE_ENVIRONMENT" -> "Development",
      "USERS_CONFIGURATION_INLINE" ->
        """[{"SubjectId":"1","Username":"michael@example.com","Password":"password",
          |"Claims":[{"Type":"name","Value":"Michael Scott","ValueType":"string"},
          |{"Type":"email","Value":"michael@example.com","ValueType":"string"}]}]""".stripMargin,
      "CLIENTS_CONFIGURATION_INLINE" ->
        s"""[{"ClientId":"foo","ClientSecrets":["bar"],
           |"AllowedGrantTypes":["authorization_code"],"RequirePkce":false,
           |"RequireConsent":false,"RedirectUris":["$callbackUrl"],
           |"AllowedScopes":["openid","profile","email"]}]""".stripMargin
    ),
    waitStrategy =
      Wait.forHttp("/.well-known/openid-configuration").forPort(8080)
  )

  private def authorizationCallback(oidcUrl: String): String = {
    val client =
      HttpClient.newBuilder().cookieHandler(new CookieManager()).build()
    def get(url: String): HttpResponse[String] =
      client.send(
        HttpRequest.newBuilder(URI.create(url)).GET().build(),
        HttpResponse.BodyHandlers.ofString()
      )
    def nextUrl(response: HttpResponse[String]): String =
      response
        .uri()
        .resolve(response.headers().firstValue("location").orElseThrow())
        .toString
    def encoded(value: String): String = URLEncoder.encode(value, UTF_8)

    val authorize = get(
      s"$oidcUrl/connect/authorize?client_id=foo&response_type=code&scope=openid%20profile%20email&redirect_uri=${encoded(callbackUrl)}"
    )
    authorize.statusCode() mustBe 302
    val loginPage = get(nextUrl(authorize))
    loginPage.statusCode() mustBe 200
    val document = Jsoup.parse(loginPage.body())
    val returnUrl =
      document.select("input[name=Input.ReturnUrl]").first().`val`()
    val csrf =
      document.select("input[name=__RequestVerificationToken]").first().`val`()
    val form = Seq(
      "Input.ReturnUrl" -> returnUrl,
      "Input.Username" -> "michael@example.com",
      "Input.Password" -> "password",
      "Input.Button" -> "login",
      "__RequestVerificationToken" -> csrf
    ).map { case (key, value) => s"${encoded(key)}=${encoded(value)}" }
      .mkString("&")

    val login = client.send(
      HttpRequest
        .newBuilder(loginPage.uri().resolve("/Account/Login"))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .POST(HttpRequest.BodyPublishers.ofString(form))
        .build(),
      HttpResponse.BodyHandlers.ofString()
    )
    login.statusCode() mustBe 302
    val callback = get(nextUrl(login))
    callback.statusCode() mustBe 302
    val location = nextUrl(callback)
    location must startWith(s"$callbackUrl?code=")
    URI.create(location).getRawQuery
  }

  private def configureTenant(oidcUrl: String, clientSecret: String): Unit = {
    val config = OAuth2Config(
      clientId = "foo",
      clientSecret = Some(clientSecret),
      tokenUrl = s"$oidcUrl/connect/token",
      userInfoUrl = s"$oidcUrl/connect/userinfo",
      callbackUrl = callbackUrl,
      scope = "openid profile email"
    )
    setupEnvBlocking(
      tenants = Seq(
        tenant.copy(
          authProvider = AuthProvider.OAuth2,
          authProviderSettings = config.asJson
        )
      ),
      users = Seq(daikokuAdmin),
      teams = Seq(defaultAdminTeam),
      keyrings = Seq(adminApiKeyring),
      subscriptions = Seq(adminApiSubscription)
    )
  }

  "OIDC login" should {
    "reject invalid client credentials and log the provider response at debug level" in {
      val oidcUrl = s"http://${container.host}:${container.mappedPort(8080)}"
      configureTenant(oidcUrl, "wrong-secret")
      val query = authorizationCallback(oidcUrl)
      val oauthLogger =
        LoggerFactory.getLogger("oauth2-config").asInstanceOf[Logger]
      val originalLevel = oauthLogger.getLevel
      val appender = new ListAppender[ILoggingEvent]()
      appender.start()
      oauthLogger.addAppender(appender)
      oauthLogger.setLevel(Level.DEBUG)
      try {
        val response = Await.result(
          daikokuComponents.env.wsClient
            .url(s"http://127.0.0.1:$port/auth/oauth2/callback?$query")
            .withHttpHeaders("Host" -> tenant.domain)
            .withFollowRedirects(false)
            .get(),
          15.seconds
        )
        response.status mustBe 401
        (response.json \ "error")
          .as[String] mustBe "Missing or invalid OAuth2 access token"
        response.cookies.exists(_.name == "daikoku-session") mustBe false
        val events = appender.list.asScala.toSeq
        events.exists(event =>
          event.getLevel == Level.WARN && event.getFormattedMessage
            .contains("error=invalid_client")
        ) mustBe true
        events.exists(event =>
          event.getLevel == Level.DEBUG && event.getFormattedMessage
            .contains("\"error\":\"invalid_client\"")
        ) mustBe true
      } finally {
        oauthLogger.detachAppender(appender)
        oauthLogger.setLevel(originalLevel)
        appender.stop()
      }
    }
  }
}
