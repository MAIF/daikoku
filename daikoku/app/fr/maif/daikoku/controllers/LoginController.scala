package fr.maif.daikoku.controllers

import cats.data.EitherT
import cats.implicits.catsSyntaxOptionId
import com.eatthepath.otp.TimeBasedOneTimePasswordGenerator
import com.google.common.base.Charsets
import controllers.Assets
import fr.maif.daikoku.actions.{
  DaikokuAction,
  DaikokuTenantAction,
  DaikokuTenantActionContext,
  DaikokuUnauthenticatedAction
}
import fr.maif.daikoku.audit.{AuditTrailEvent, AuthorizationLevel}
import fr.maif.daikoku.controllers.AppError.getErrorMessage
import fr.maif.daikoku.domain.*
import fr.maif.daikoku.domain.TeamPermission.Administrator
import fr.maif.daikoku.env.Env
import fr.maif.daikoku.logger.AppLogger
import fr.maif.daikoku.login.*
import fr.maif.daikoku.login.AuthProvider.*
import fr.maif.daikoku.services.{AccountCreationService, CmsPage, UserService}
import fr.maif.daikoku.utils.*
import fr.maif.daikoku.utils.Cypher.decrypt
import fr.maif.daikoku.utils.future.EnhancedObject
import org.apache.commons.codec.binary.Base32
import org.apache.pekko.actor.ActorSystem
import org.apache.pekko.http.scaladsl.util.FastFuture
import org.apache.pekko.pattern.after
import org.joda.time.DateTime
import org.mindrot.jbcrypt.BCrypt
import play.api.i18n.MessagesApi
import play.api.libs.json.{JsNull, JsObject, JsString, JsValue, Json}
import play.api.mvc.*
import play.api.routing.Router.RequestImplicits.WithHandlerDef

import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.Base64
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import javax.crypto.spec.SecretKeySpec
import scala.collection.concurrent.TrieMap
import scala.concurrent.duration.{DurationInt, FiniteDuration}
import scala.concurrent.{ExecutionContext, Future}

class LoginController(
    DaikokuAction: DaikokuAction,
    DaikokuUnauthenticatedAction: DaikokuUnauthenticatedAction,
    DaikokuTenantAction: DaikokuTenantAction,
    env: Env,
    cc: ControllerComponents,
    translator: Translator,
    assets: Assets,
    accountCreationService: AccountCreationService,
    userService: UserService,
    localLoginSupport: LocalLoginSupport
) extends AbstractController(cc) {
  implicit val ec: ExecutionContext = env.defaultExecutionContext
  implicit val ev: Env = env
  implicit val tr: Translator = translator
  implicit val as: ActorSystem = env.defaultActorSystem
  implicit val m: MessagesApi = messagesApi

  def maintenanceLogin(provider: String) =
    Action.async { request =>
      {
        val maybeTenant: Option[Tenant] =
          request.attrs.get(IdentityAttrs.TenantKey)
        val maybeAuthProvider = AuthProvider(provider)

        def process(
            tenant: Tenant,
            authProvider: AuthProvider
        ): Future[Result] = {
          if (
            tenant.authProvider != authProvider && authProvider != AuthProvider.Local
          ) {
            Errors.craftResponseResultF(
              "Bad authentication provider",
              Results.BadRequest
            )
          } else {
            // log in user if admin
            request.body.asFormUrlEncoded match {
              case None =>
                Errors.craftResponseResultF(
                  "No credentials found",
                  Results.BadRequest
                )
              case Some(form) =>
                (
                  form.get("username").map(_.last).map(_.toLowerCase),
                  form.get("password").map(_.last)
                ) match {
                  case (Some(username), Some(password)) =>
                    authProvider match {
                      case AuthProvider.Local =>
                        AuditTrailEvent(
                          s"unauthenticated user with $username has tried to login [local provider]"
                        ).logUnauthenticatedUserEvent(tenant)
                        val localConfig = LocalLoginConfig.fromJsons(
                          tenant.authProviderSettings
                        )
                        bindLocalUser(
                          localConfig.sessionMaxAge,
                          tenant,
                          request.request,
                          localLoginSupport
                            .bindUser(username, password, tenant)
                            .flatMap { user =>
                              if (user.isDaikokuAdmin)
                                EitherT.pure[Future, AppError](user)
                              else
                                EitherT(
                                  env.dataStore.teamRepo
                                    .isTenantAdmin(tenant.id, user.id)
                                    .map(isTenantAdmin =>
                                      if (isTenantAdmin) Right(user)
                                      else Left(AppError.Unauthorized: AppError)
                                    )
                                )
                            }
                        )
                      case _ =>
                        after(3.seconds)(
                          Errors.craftResponseResultF(
                            "No matching provider found",
                            Results.BadRequest
                          )
                        )

                    }
                  case _ =>
                    after(3.seconds)(
                      Errors.craftResponseResultF(
                        "No credentials found",
                        Results.BadRequest
                      )
                    )

                }
            }
          }
        }

        (maybeTenant, maybeAuthProvider) match {
          case (_, None) =>
            Errors.craftResponseResultF(
              "Bad authentication provider",
              Results.BadRequest
            )
          case (None, Some(authProvider)) =>
            TenantHelper.withTenant(request, env) { tenant =>
              process(tenant, authProvider)
            }
          case (Some(tenant), Some(authProvider)) =>
            process(tenant, authProvider)
        }
      }
    }

  def getAuthContext: Action[AnyContent] = {
    Action.async { ctx =>
      env.dataStore.tenantRepo
        .findByDomain(ctx.domain)
        .map {
          case Some(tenant) =>
            Ok(Json.obj("provider" -> tenant.authProvider.name))
          case None => AppError.EntityNotFound("tenant").render()
        }
    }
  }

  private def findAuthCmsPage(
      ctx: DaikokuTenantActionContext[AnyContent],
      cmsPagePath: String
  ): Future[Option[CmsPage]] = {
    val nativeRequested = ctx.request.getQueryString("native").isDefined

    if (nativeRequested) {
      FastFuture.successful(None)
    } else {
      env.dataStore.cmsRepo
        .findByPath(ctx.tenant.id, cmsPagePath)
        .map(_.filter(_.visible))
    }
  }

  private def renderAuthCmsPage(
      ctx: DaikokuTenantActionContext[AnyContent],
      page: CmsPage
  ): Future[Result] = {
    val request = ctx.request.asInstanceOf[Request[JsValue]]

    page
      .render(
        page.maybeWithoutUserToUserContext(ctx.tenant, request.some),
        req = None
      )
      .map { case (body, contentType) => Ok(body).as(contentType) }
  }

  private def authScreen(
      ctx: DaikokuTenantActionContext[AnyContent],
      cmsPagePath: String
  ): Future[Result] =
    findAuthCmsPage(ctx, cmsPagePath).flatMap {
      case Some(page) => renderAuthCmsPage(ctx, page)

      case None if env.config.isDev =>
        val query = Seq("native=true", ctx.request.rawQueryString)
          .filter(_.nonEmpty)
          .mkString("&")

        val url = env.getDaikokuUrl(
          ctx.tenant,
          s"${ctx.request.path}?$query",
          request = ctx.request
        )

        FastFuture.successful(Redirect(url))

      case None => assets.at("index.html").apply(ctx.request)
    }

  def signupPage() =
    DaikokuTenantAction.async { ctx =>
      authScreen(ctx, "/auth/signup")
    }

  def resetPage() =
    DaikokuTenantAction.async { ctx =>
      authScreen(ctx, "/auth/reset")
    }

  def resetValidatePage() =
    DaikokuTenantAction.async { ctx =>
      authScreen(ctx, "/auth/reset-password")
    }

  def twoFactorPage() =
    DaikokuTenantAction.async { ctx =>
      authScreen(ctx, "/auth/2fa")
    }

  def loginPage(provider: String) =
    DaikokuTenantAction.async { ctx =>
      AuthProvider(provider) match {
        case None =>
          Errors.craftResponseResultF(
            "Bad authentication provider",
            Results.BadRequest
          )
        case Some(p)
            if ctx.tenant.authProvider != p && p != AuthProvider.Local =>
          Errors.craftResponseResultF(
            "Bad authentication provider",
            Results.BadRequest
          )
        case Some(p) =>
          p match {
            case Otoroshi => FastFuture.successful(Redirect("/"))
            case OAuth2 =>
              implicit val req: Request[AnyContent] = ctx.request
              val authConfig = OAuth2Config
                .fromJson(ctx.tenant.authProviderSettings)
                .toOption
                .get
              val redirect = ctx.request.getQueryString("redirect")
              val clientId = authConfig.clientId
              val responseType = "code"
              val scope = authConfig.scope // "openid profile email name"
              val redirectUri = authConfig.callbackUrl
              val (codeVerifier, codeChallenge, codeChallengeMethod) =
                OAuth2Support.generatePKCECodes(
                  authConfig.pkceConfig.map(_.algorithm)
                )
              val (loginUrl, sessionParams) =
                if (authConfig.pkceConfig.exists(_.enabled)) {
                  (
                    s"${authConfig.loginUrl}?scope=$scope&client_id=$clientId&response_type=$responseType&redirect_uri=$redirectUri&code_challenge=$codeChallenge&code_challenge_method=$codeChallengeMethod",
                    Seq("code_verifier" -> codeVerifier)
                  )
                } else {
                  (
                    s"${authConfig.loginUrl}?scope=$scope&client_id=$clientId&response_type=$responseType&redirect_uri=$redirectUri",
                    Seq.empty[(String, String)]
                  )
                }

              FastFuture.successful(
                Redirect(
                  loginUrl
                ).addingToSession(
                  sessionParams ++ Map(
                    "redirect" -> redirect.getOrElse("/")
                  )*
                )
              )
            case _ =>
              authScreen(ctx, "/auth/login")
          }
      }
    }

  def bindUser(
      sessionMaxAge: Int,
      tenant: Tenant,
      request: RequestHeader,
      f: => Future[Option[User]]
  ): Future[Result] = {
    f.flatMap {
      case None =>
        after(3.seconds)(
          {
            FastFuture.successful(BadRequest(Json.obj("error" -> true)))
          }
        )
      case Some(user) if user.failedLoginAttempts != 0 =>
        val delay = userService.delayForAttempt(user)
        after(delay.seconds)(BadRequest(Json.obj("error" -> true)).future)

      case Some(user) =>
        user.twoFactorAuthentication match {
          case Some(auth) if auth.enabled =>
            val keyGenerator = KeyGenerator.getInstance("HmacSHA1")
            keyGenerator.init(160)
            val token =
              new Base32().encodeAsString(keyGenerator.generateKey.getEncoded)

            env.dataStore.userRepo
              .save(
                user.copy(
                  twoFactorAuthentication = Some(auth.copy(token = token)),
                  failedLoginAttempts = 0
                )
              )
              .flatMap {
                case true =>
                  FastFuture.successful(Redirect(s"/2fa?token=$token"))
                case false =>
                  after(3.seconds)(
                    FastFuture
                      .successful(BadRequest(Json.obj("error" -> true)))
                  )

              }
          case _ => createSession(sessionMaxAge, user, request, tenant)
        }
    }
  }

  def bindUserV2(
      sessionMaxAge: Int,
      tenant: Tenant,
      request: RequestHeader,
      f: => EitherT[Future, AppError, User]
  ): Future[Result] = {

    val value: EitherT[Future, AppError, Result] = f.flatMap { user =>
      user.twoFactorAuthentication match {
        case Some(auth) if auth.enabled =>
          val keyGenerator = KeyGenerator.getInstance("HmacSHA1")
          keyGenerator.init(160)
          val token =
            new Base32().encodeAsString(keyGenerator.generateKey.getEncoded)

          EitherT(
            env.dataStore.userRepo
              .save(
                user.copy(twoFactorAuthentication =
                  Some(auth.copy(token = token))
                )
              )
              .map {
                case true => Right(Redirect(s"/2fa?token=$token"))
                case false =>
                  Left(AppError.InternalServerError("Failed to save user"))
              }
          )
        case _ =>
          EitherT.liftF(createSession(sessionMaxAge, user, request, tenant))
      }
    }

    value.foldF(
      error =>
        after(3.seconds)(
          error.renderF()
        ),
      r => r.future
    )
  }

  private def bindLocalUser(
      sessionMaxAge: Int,
      tenant: Tenant,
      request: RequestHeader,
      f: => EitherT[Future, AppError, User]
  ): Future[Result] = {
    val result: EitherT[Future, AppError, Result] = f.flatMap { user =>
      EitherT.liftF(userService.resetAttempts(user)).flatMap { cleanUser =>
        cleanUser.twoFactorAuthentication match {
          case Some(auth) if auth.enabled =>
            val keyGenerator = KeyGenerator.getInstance("HmacSHA1")
            keyGenerator.init(160)
            val token =
              new Base32().encodeAsString(keyGenerator.generateKey.getEncoded)

            EitherT(
              env.dataStore.userRepo
                .save(
                  cleanUser.copy(twoFactorAuthentication =
                    Some(auth.copy(token = token))
                  )
                )
                .map {
                  case true => Right(Redirect(s"/2fa?token=$token"))
                  case false =>
                    Left(AppError.InternalServerError("Failed to save user"))
                }
            )
          case _ =>
            EitherT
              .liftF(createSession(sessionMaxAge, cleanUser, request, tenant))
        }
      }
    }

    result.foldF(
      {
        case AppError.LoginRateLimited(delay) =>
          after(delay.seconds)(
            FastFuture.successful(BadRequest(Json.obj("error" -> true)))
          )
        case AppError.Unauthorized =>
          after(3.seconds)(
            FastFuture.successful(BadRequest(Json.obj("error" -> true)))
          )
        case error =>
          after(3.seconds)(error.renderF())
      },
      r => r.future
    )
  }

  private def bindUserOAuth2(
      sessionMaxAge: Int,
      tenant: Tenant,
      request: RequestHeader,
      f: => EitherT[Future, AppError, (User, Option[String])]
  ): Future[Result] = {

    val value: EitherT[Future, AppError, Result] = f.flatMap {
      case (user, idToken) =>
        user.twoFactorAuthentication match {
          case Some(auth) if auth.enabled =>
            val keyGenerator = KeyGenerator.getInstance("HmacSHA1")
            keyGenerator.init(160)
            val token =
              new Base32().encodeAsString(keyGenerator.generateKey.getEncoded)

            EitherT(
              env.dataStore.userRepo
                .save(
                  user.copy(twoFactorAuthentication =
                    Some(auth.copy(token = token))
                  )
                )
                .map {
                  case true => Right(Redirect(s"/2fa?token=$token"))
                  case false =>
                    Left(AppError.InternalServerError("Failed to save user"))
                }
            )
          case _ =>
            EitherT.liftF(
              createSession(sessionMaxAge, user, request, tenant, idToken)
            )
        }
    }

    value.foldF(
      {
        case AppError.UserNotAllowed(email) =>
          val errorMsg = URLEncoder.encode(
            s"User $email is not allowed to access this application",
            "UTF-8"
          )
          FastFuture.successful(Redirect(s"/informations?error=$errorMsg"))
        case error =>
          after(3.seconds)(
            error.renderF()
          )

      },
      r => r.future
    )
  }

  /** Deletes a session and any impersonation session spawned from it, so that
    * leaving/logging out never leaves a reusable impersonation session behind.
    */
  private def deleteSessionWithImpersonations(session: UserSession) =
    for {
      _ <- env.dataStore.userSessionRepo.deleteById(session.id)
      _ <- env.dataStore.userSessionRepo.deleteByImpersonatorSessionId(
        session.sessionId
      )
    } yield ()

  private def createSession(
      sessionMaxAge: Int,
      user: User,
      request: RequestHeader,
      tenant: Tenant,
      idToken: Option[String] = None
  ) = {
    env.dataStore.userSessionRepo
      .findByUserEmailWithoutImpersonator(user.email)
      .map {
        case Some(session) =>
          session.copy(expires = DateTime.now().plusSeconds(sessionMaxAge))
        case None =>
          UserSession(
            id = DatastoreId(IdGenerator.token(32)),
            userId = user.id,
            userName = user.name,
            userEmail = user.email,
            impersonatorId = None,
            impersonatorName = None,
            impersonatorEmail = None,
            impersonatorSessionId = None,
            sessionId = UserSessionId(IdGenerator.token),
            created = DateTime.now(),
            expires = DateTime.now().plusSeconds(sessionMaxAge),
            ttl = FiniteDuration(sessionMaxAge, TimeUnit.SECONDS)
          )
      }
      .flatMap { session =>
        val host = tenant.hostFor(Some(env.requestHost(request)))
        val savePreferredDomain =
          if (
            user.preferredDomains.exists((t, h) => t == tenant.id && h == host)
          )
            FastFuture.successful(0L)
          else
            env.dataStore.userRepo.save(
              user.copy(preferredDomains =
                user.preferredDomains + (tenant.id -> host)
              )
            )
        for {
          _ <- env.dataStore.userSessionRepo.save(session)
          _ <- savePreferredDomain
        } yield {
          AuditTrailEvent(
            s"${user.name} has connected to ${tenant.name} with ${user.email} address"
          ).logTenantAuditEvent(
            tenant,
            user,
            session,
            request,
            TrieMap[String, String](),
            AuthorizationLevel.AuthorizedSelf
          )

          var redirectUri = request.session
            .get("redirect")
            .getOrElse(request.getQueryString("redirect").getOrElse("/"))

          redirectUri =
            if (redirectUri.startsWith("/api/")) "/" else redirectUri

          try {
            redirectUri = new String(
              Base64.getUrlDecoder.decode(redirectUri),
              StandardCharsets.UTF_8
            )
          } catch {
            case _: Throwable =>
          }

          val baseSession = Map("sessionId" -> session.sessionId.value) ++
            idToken.map(t => "id_token" -> t)

          Redirect(redirectUri)
            .withSession(baseSession.toSeq*)
            .removingFromSession("redirect")(using request)
        }
      }
  }

  def actualLogin(
      provider: String,
      ctx: DaikokuTenantActionContext[AnyContent]
  ): Future[Result] = {
    AuthProvider(provider) match {
      case None =>
        after(3.seconds)(
          Errors.craftResponseResultF(
            "Bad authentication provider",
            Results.BadRequest
          )
        )

      case Some(p) if ctx.tenant.authProvider != p && p != AuthProvider.Local =>
        after(3.seconds)(
          Errors.craftResponseResultF(
            "Bad authentication provider",
            Results.BadRequest
          )
        )
      case Some(p) if p == AuthProvider.OAuth2 =>
        val maybeOAuth2Config =
          OAuth2Config.fromJson(ctx.tenant.authProviderSettings)

        maybeOAuth2Config match {
          case Right(authConfig) =>
            bindUserOAuth2(
              authConfig.sessionMaxAge,
              ctx.tenant,
              ctx.request,
              OAuth2Support
                .bindUser(ctx.request, authConfig, ctx.tenant, env)
            )
          case Left(e) =>
            after(3.seconds)(
              Errors.craftResponseResultF(
                "Invalid OAuth Config",
                Results.BadRequest
              )
            )
        }
      case Some(p) =>
        ctx.request.body.asFormUrlEncoded match {
          case None =>
            Errors.craftResponseResultF(
              "No credentials found",
              Results.BadRequest
            )
          case Some(form) =>
            (
              form.get("username").map(_.last).map(_.toLowerCase),
              form.get("password").map(_.last)
            ) match {
              case (Some(username), Some(password)) =>
                p match {
                  case AuthProvider.Local =>
                    AuditTrailEvent(
                      s"unauthenticated user with $username has tried to login [local provider]"
                    ).logUnauthenticatedUserEvent(ctx.tenant)
                    val localConfig = LocalLoginConfig.fromJsons(
                      ctx.tenant.authProviderSettings
                    )

                    bindLocalUser(
                      localConfig.sessionMaxAge,
                      ctx.tenant,
                      ctx.request,
                      localLoginSupport.bindUser(username, password, ctx.tenant)
                    )

                  case AuthProvider.Otoroshi =>
                    // as otoroshi already done the job, nothing to do here
                    AuditTrailEvent(
                      s"unauthenticated user with $username has tried to login [Otoroshi provider]"
                    ).logUnauthenticatedUserEvent(ctx.tenant)
                    FastFuture.successful(
                      Redirect(
                        ctx.request.session.get("redirect").getOrElse("/")
                      ).removingFromSession(
                        "redirect"
                      )(using ctx.request)
                    )
                  case AuthProvider.LDAP =>
                    AuditTrailEvent(
                      s"unauthenticated user with $username has tried to login [LDAP provider]"
                    ).logUnauthenticatedUserEvent(ctx.tenant)

                    if (password.length <= 0) {
                      return BadRequest(
                        Json.obj("error" -> "something happened")
                      ).future
                    }

                    val ldapConfig =
                      LdapConfig.fromJsons(ctx.tenant.authProviderSettings)

                    LdapSupport.bindUser(
                      username,
                      password,
                      ctx.tenant,
                      env,
                      Some(ldapConfig)
                    ) match {
                      case Left(_) =>
                        val localConfig = LocalLoginConfig.fromJsons(
                          ctx.tenant.authProviderSettings
                        )

                        // For users without a local password (e.g. pure LDAP users), local.scala skips
                        // the increment. We handle it here so that LDAP failures are always counted.
                        val auth: EitherT[Future, AppError, User] = EitherT(
                          env.dataStore.userRepo
                            .findByEmail(username.trim)
                            .flatMap {
                              case Some(u) if u.password.isEmpty =>
                                userService.incrementAttempts(u).map {
                                  updated =>
                                    Left(
                                      AppError.LoginRateLimited(
                                        userService.delayForAttempt(updated)
                                      )
                                    ): Either[AppError, User]
                                }
                              case _ =>
                                localLoginSupport
                                  .bindUser(username, password, ctx.tenant)
                                  .value
                            }
                        )

                        bindLocalUser(
                          localConfig.sessionMaxAge,
                          ctx.tenant,
                          ctx.request,
                          auth
                        )

                      case Right(user) =>
                        bindLocalUser(
                          ldapConfig.sessionMaxAge,
                          ctx.tenant,
                          ctx.request,
                          EitherT.liftF(user)
                        )
                    }
                  case _ =>
                    after(3.seconds)(
                      Errors.craftResponseResultF(
                        "No matching provider found",
                        Results.BadRequest
                      )
                    )

                }
              case _ =>
                after(3.seconds)(
                  Errors.craftResponseResultF(
                    "No credentials found",
                    Results.BadRequest
                  )
                )
            }
        }
    }
  }

  def login(provider: String) =
    DaikokuTenantAction.async { ctx =>
      actualLogin(provider, ctx)
    }

  def loginGet(provider: String) =
    DaikokuTenantAction.async { ctx =>
      actualLogin(provider, ctx)
    }

  def logout(): Action[AnyContent] =
    DaikokuTenantAction.async { ctx =>
      ctx.request.attrs.get(IdentityAttrs.SessionKey) match {
        case None =>
          FastFuture.successful(
            Redirect(s"/auth/${ctx.tenant.authProvider.name}/login")
          )
        case Some(_) =>
          logoutConnectedUser()(ctx.request)
      }
    }

  private def logoutConnectedUser(): Action[AnyContent] =
    DaikokuAction.async { ctx =>
      val redirectURI: String = ctx.tenant.tenantMode match {
        case Some(TenantMode.Maintenance) =>
          env.getDaikokuUrl(ctx.tenant, "/maintenance", request = ctx.request)
        case _ =>
          ctx.request
            .getQueryString("redirect")
            .getOrElse(
              env.getDaikokuUrl(ctx.tenant, "/", request = ctx.request)
            )
      }

      AuthProvider(ctx.tenant.authProvider.name) match {
        case Some(AuthProvider.Otoroshi) =>
          val session = ctx.request.attrs(IdentityAttrs.SessionKey)
          deleteSessionWithImpersonations(session).map { _ =>
            AuditTrailEvent(
              s"${session.userEmail} disconnect his account from ${ctx.tenant.name} [Otoroshi provider]"
            ).logTenantAuditEvent(
              ctx.tenant,
              ctx.user,
              session,
              ctx.request,
              ctx.ctx,
              AuthorizationLevel.AuthorizedSelf
            )
            Redirect(s"/.well-known/otoroshi/logout?redirect=$redirectURI")
          }
        case Some(AuthProvider.OAuth2) =>
          val session = ctx.request.attrs(IdentityAttrs.SessionKey)
          deleteSessionWithImpersonations(session).map { _ =>
            AuditTrailEvent(
              s"${session.userEmail} disconnect his account from ${ctx.tenant.name} [OAuth2 provider]"
            ).logTenantAuditEvent(
              ctx.tenant,
              ctx.user,
              session,
              ctx.request,
              ctx.ctx,
              AuthorizationLevel.AuthorizedSelf
            )
            val idToken = ctx.request.session.get("id_token").getOrElse("")
            val logoutTarget: String =
              OAuth2Config
                .fromJson(ctx.tenant.authProviderSettings) match {
                case Left(error) =>
                  redirectURI
                case Right(config: OAuth2Config) =>
                  config.logoutUrl match {
                    case None => redirectURI
                    case Some(url) =>
                      url
                        .replace(
                          "${idTokenHint}",
                          URLEncoder.encode(idToken, "UTF-8")
                        )
                        .replace(
                          "${redirect}",
                          URLEncoder.encode(
                            redirectURI,
                            "UTF-8"
                          )
                        )
                        .replace(
                          "${clientId}",
                          URLEncoder.encode(
                            (ctx.tenant.authProviderSettings \ "clientId")
                              .as[String],
                            "UTF-8"
                          )
                        )
                  }
              }
            Redirect(logoutTarget)
              .removingFromSession("sessionId", "id_token")(using ctx.request)
          }
        case _ =>
          val session = ctx.request.attrs(IdentityAttrs.SessionKey)
          deleteSessionWithImpersonations(session).map { _ =>
            AuditTrailEvent(
              s"${session.userEmail} disconnect his account from ${ctx.tenant.name} [Local/Other provider]"
            ).logTenantAuditEvent(
              ctx.tenant,
              ctx.user,
              session,
              ctx.request,
              ctx.ctx,
              AuthorizationLevel.AuthorizedSelf
            )
            Redirect(redirectURI).removingFromSession("sessionId")(using
              ctx.request
            )
          }
      }
    }

  ///////// Local login module routes /////////////

  val passwordPattern = java.util.regex.Pattern
    .compile("^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[#$^+=!*()@%&]).{8,1000}$")

  def validateUserCreationForm(
      name: String,
      email: String,
      password: String,
      confirmPassword: String
  ): Either[AppError, Unit] = {

    if (name.trim().isEmpty()) {
      Left(
        AppError.BadRequestWithCode("name.empty", "Name should not be empty")
      )
    } else if (email.trim().isEmpty()) {
      Left(
        AppError.BadRequestWithCode(
          "email.empty",
          "Email address should not be empty"
        )
      )
    } else {
      (password.trim(), confirmPassword.trim()) match {
        case (pwd1, pwd2) if pwd1 != pwd2 =>
          Left(
            AppError.BadRequestWithCode(
              "password.mismatch",
              "Your passwords does not match"
            )
          )
        case (pwd1, pwd2) if pwd1.isEmpty || pwd2.isEmpty =>
          Left(
            AppError.BadRequestWithCode(
              "password.empty",
              "Your password can't be empty"
            )
          )
        case (pwd1, _) if passwordPattern.matcher(pwd1).matches() => Right(())
        case _ =>
          Left(
            AppError.BadRequestWithCode(
              "password.weak",
              "Your password should be longer than 8 characters and contains letters, capitalized letters, numbers and special characters (#$^+=!*()@%&) !"
            )
          )
      }
    }
  }

  def createUser() =
    DaikokuTenantAction.async(parse.json) { ctx =>
      val body = ctx.request.body.as[JsObject]
      val email = (body \ "email").as[String]
      val name = (body \ "name").as[String]
      val avatar = (body \ "avatar").asOpt[String].getOrElse(User.DEFAULT_IMAGE)
      val password = (body \ "password").as[String]
      val confirmPassword = (body \ "confirmPassword").as[String]

      // verifier le resultat du formulaire
      // verifier que le user n'existe pas deja
      // passer a l'etape suivante

      (for {
        _ <- EitherT.cond[Future][AppError, Unit](
          ctx.tenant.authProvider == AuthProvider.Local,
          (),
          AppError.ForbiddenAction
        )
        maybeUser <- EitherT.liftF(
          env.dataStore.userRepo.findByEmail(email)
        )
        // todo: tester la presence desessentiel ??
        _ <- EitherT.cond[Future](
          maybeUser.forall(user =>
            accountCreationService
              .canSignUpOver(user, ctx.tenant.accountCreationProcess)
          ),
          (),
          AppError.BadRequestWithCode(
            "email.exists",
            "Email address already exists"
          )
        )
        randomId = IdGenerator.token(128)
        accountCreationId = DemandId(IdGenerator.token(32))
        _ <- EitherT.fromEither[Future](
          validateUserCreationForm(
            name,
            email,
            password,
            confirmPassword
          )
        )
        _ <- EitherT.liftF(
          env.dataStore.accountCreationRepo.save(
            AccountCreation(
              id = accountCreationId,
              randomId = randomId,
              email = email,
              avatar = avatar,
              name = name,
              password = BCrypt.hashpw(password, BCrypt.gensalt()),
              creationDate = DateTime.now(),
              validUntil = DateTime.now().plusMinutes(15),
              steps = ctx.tenant.accountCreationProcess.map(step =>
                WorkflowStep(
                  id = WorkflowStepId(IdGenerator.token),
                  state = step match {
                    case _: ValidationStep.Form =>
                      WorkflowState.Accepted
                    case _ => WorkflowState.Waiting
                  },
                  step = step
                )
              ),
              state = WorkflowState.Waiting,
              value = body - "confirmPassword" - "password",
              fromTenant = ctx.tenant.id,
              preferredDomains = Map(
                ctx.tenant.id -> ctx.tenant.hostFor(
                  env.requestHost(ctx.request).some
                )
              )
            )
          )
        )
        result <- accountCreationService.runAccountCreationProcess(
          accountCreationId,
          ctx.tenant
        )
      } yield result)
        .leftMap(_.render())
        .merge
    }

  def validateAccountCreationAttempt(): Action[AnyContent] = {
    DaikokuUnauthenticatedAction.async { ctx =>
      (for {
        encryptedToken <- EitherT.fromOption[Future][AppError, String](
          ctx.request.getQueryString("token"),
          AppError.EntityNotFound("token from query")
        )
        token <- EitherT.pure[Future, AppError](
          decrypt(env.config.cypherSecret, encryptedToken, ctx.tenant)
        )
        validator <- EitherT.fromOptionF[Future, AppError, StepValidator](
          env.dataStore.stepValidatorRepo
            .findByToken(ctx.tenant.id, token),
          AppError.EntityNotFound("token")
        )
        _ <- accountCreationService.validateAccountCreationWithStepValidator(
          validator,
          ctx.tenant
        )
        accountCreation <-
          EitherT.fromOptionF[Future, AppError, AccountCreation](
            env.dataStore.accountCreationRepo
              .findById(validator.demandId),
            AppError.EntityNotFound("Account creation")
          )
        step <- EitherT.fromOption[Future][AppError, WorkflowStep](
          accountCreation.steps.find(_.id == validator.step),
          AppError.EntityNotFound("Account creation step")
        )
      } yield {
        val isEmailConfirm = step.step match {
          case ValidationStep.Email(_, _, _, title)
              if title.toLowerCase().contains("confirmation") =>
            true
          case _ => false
        }

        val messageId = (isEmailConfirm, accountCreation.state) match {
          case (true, WorkflowState.Accepted) =>
            "account-creation-validation-email"
          case (true, _) => "account-creation-validation-email-waiting"
          case _         => "account-creation-accept"
        }
        Redirect(
          env.getDaikokuUrl(
            ctx.tenant,
            s"/informations?message=$messageId",
            request = ctx.request
          )
        )
      }).leftMap(error =>
        Redirect(
          env.getDaikokuUrl(
            ctx.tenant,
            s"/informations?error=${error.getErrorMessage()}",
            request = ctx.request
          )
        )
      ).merge
    }
  }

  def declineAccountCreationAttempt() =
    DaikokuUnauthenticatedAction.async { ctx =>
      (for {
        encryptedToken <- EitherT.fromOption[Future](
          ctx.request.getQueryString("token"),
          AppError.EntityNotFound("token from query")
        )
        token <- EitherT.pure[Future, AppError](
          decrypt(env.config.cypherSecret, encryptedToken, ctx.tenant)
        )
        validator <- EitherT.fromOptionF(
          env.dataStore.stepValidatorRepo
            .findByToken(ctx.tenant.id, token),
          AppError.EntityNotFound("token")
        )
        _ <- accountCreationService.declineAccountCreationWithStepValidator(
          validator,
          ctx.tenant
        )
        result <- EitherT.pure[Future, AppError](
          Redirect(
            env.getDaikokuUrl(
              ctx.tenant,
              "/informations?message=account-creation-decline",
              request = ctx.request
            )
          )
        )
      } yield result)
        .leftMap(error =>
          Redirect(
            env.getDaikokuUrl(
              ctx.tenant,
              s"/informations?error=${error.getErrorMessage()}",
              request = ctx.request
            )
          )
        )
        .merge
    }

  def createUserValidation() =
    DaikokuTenantAction.async { ctx =>
      ctx.request.getQueryString("id") match {
        case _ if ctx.tenant.authProvider != AuthProvider.Local =>
          AppError.ForbiddenAction.renderF()
        case None =>
          Errors.craftResponseResultF(
            "The user creation has failed.",
            Results.BadRequest
          )
        case Some(id) =>
          env.dataStore.accountCreationRepo
            .findByRandomId(id)
            .flatMap {
              case Some(accountCreation)
                  if accountCreation.validUntil.isBefore(DateTime.now()) =>
                env.dataStore.accountCreationRepo
                  .deleteById(accountCreation.id.value)
                  .map { _ =>
                    Redirect("/signup?error=not.valid.anymore")
                  }
              case Some(accountCreation)
                  if accountCreation.validUntil.isAfter(DateTime.now()) =>
                env.dataStore.userRepo
                  .findByEmail(accountCreation.email)
                  .flatMap {
                    case Some(user)
                        if user.invitation.isEmpty || user.invitation.get.registered =>
                      Errors.craftResponseResultF(
                        "This account is already enabled.",
                        Results.BadRequest
                      )
                    case optUser =>
                      val userId = optUser
                        .map(_.id)
                        .getOrElse(UserId(IdGenerator.token(32)))
                      val team = Team(
                        id = TeamId(IdGenerator.token(32)),
                        tenant = ctx.tenant.id,
                        `type` = TeamType.Personal,
                        name = s"${accountCreation.name}",
                        description = s"Team of ${accountCreation.name}",
                        users = Set(UserWithPermission(userId, Administrator)),
                        authorizedOtoroshiEntities = None,
                        contact = accountCreation.email
                      )

                      val user = User(
                        id = userId,
                        tenants = Set(ctx.tenant.id),
                        origins = Set(ctx.tenant.authProvider),
                        name = accountCreation.name,
                        email = accountCreation.email,
                        picture = accountCreation.avatar,
                        lastTenant = Some(ctx.tenant.id),
                        password = Some(accountCreation.password),
                        defaultLanguage = None,
                        preferredDomains = Map(
                          ctx.tenant.id -> ctx.tenant
                            .hostFor(env.requestHost(ctx.request).some)
                        )
                      )

                      val userCreation = for {
                        _ <-
                          env.dataStore.teamRepo
                            .forTenant(ctx.tenant.id)
                            .save(team)
                        _ <- env.dataStore.userRepo.save(user)
                        _ <-
                          env.dataStore.accountCreationRepo
                            .deleteById(accountCreation.id.value)
                      } yield ()
                      userCreation.map { _ =>
                        Status(302)(
                          Json.obj(
                            "Location" -> "/?message=user.validated.success"
                          )
                        ).withHeaders(
                          "Location" -> "/?message=user.validated.success"
                        )
                      }
                  }
              case _ =>
                Errors.craftResponseResultF(
                  "Your link is invalid",
                  Results.BadRequest
                )
            }
      }
    }

  private def sendPasswordResetMail(
      user: User,
      email: String,
      tenant: Tenant
  ): Future[Unit] = {
    val randomId = IdGenerator.token(128)
    val cypheredId = Cypher.encrypt(env.config.cypherSecret, randomId, tenant)
    val link = env.getDaikokuUrl(
      tenant,
      s"/reset/password?id=$cypheredId",
      user = user
    )
    val language =
      user.defaultLanguage.orElse(tenant.defaultLanguage).getOrElse("en")

    for {
      _ <- env.dataStore.passwordResetRepo.save(
        PasswordReset(
          id = DatastoreId(IdGenerator.token(32)),
          randomId = randomId,
          email = email,
          password = "",
          user = user.id,
          creationDate = DateTime.now(),
          validUntil = DateTime.now().plusMinutes(15)
        )
      )
      title <- translator.translate(
        "mail.reset.password.title",
        tenant,
        Map(
          "tenant" -> JsString(tenant.name),
          "tenant_data" -> tenant.toUiPayload(env)
        )
      )(using messagesApi, language, env)
      body <- translator.translate(
        "mail.reset.password.body",
        tenant,
        Map(
          "mail" -> JsString(email),
          "tenant" -> JsString(tenant.name),
          "link" -> JsString(link),
          "tenant_data" -> tenant.toUiPayload(env)
        )
      )(using messagesApi, language, env)
      _ <- tenant.mailer.send(title, Seq(email), body, tenant)(using
        ec = ec,
        translator = tr,
        messagesApi = messagesApi,
        env = env,
        language = language
      )
    } yield ()
  }

  def askForPasswordReset() =
    DaikokuTenantAction.async(parse.json) { ctx =>
      val body = ctx.request.body.as[JsObject]
      val email = (body \ "email").as[String]
//      val password = (body \ "password").as[String]
//      val confirmPassword = (body \ "confirmPassword").as[String]

      AuditTrailEvent(
        s"unauthenticated user with $email ask to reset password"
      ).logUnauthenticatedUserEvent(ctx.tenant)

      (for {
        _ <- EitherT.cond[Future][AppError, Unit](
          ctx.tenant.authProvider == AuthProvider.Local,
          (),
          AppError.ForbiddenAction
        )
        maybeUser <- EitherT.liftF[Future, AppError, Option[User]](
          env.dataStore.userRepo.findByEmail(email)
        )
        _ <- EitherT.liftF[Future, AppError, Unit](maybeUser match {
          case Some(user) => sendPasswordResetMail(user, email, ctx.tenant)
          case None       => Future.unit
        })
      } yield Ok(Json.obj("done" -> true)))
        .leftMap(_.render())
        .merge
    }

  def passwordResetValidation() =
    DaikokuTenantAction.async(parse.json) { ctx =>
      val body = ctx.request.body.as[JsObject]
      val email = (body \ "email").as[String]
      val password = (body \ "password").as[String]
      val confirmPassword = (body \ "confirmPassword").as[String]

      (for {
        _ <- EitherT.cond[Future][AppError, Unit](
          ctx.tenant.authProvider == AuthProvider.Local,
          (),
          AppError.ForbiddenAction
        )
        cypheredId <- EitherT.fromOption[Future][AppError, String](
          ctx.request.getQueryString("id"),
          AppError.BadRequestError("password.reset.error.invalid")
        )
        id = Cypher.decrypt(env.config.cypherSecret, cypheredId, ctx.tenant)
        pwdReset <- EitherT.fromOptionF[Future, AppError, PasswordReset](
          env.dataStore.passwordResetRepo
            .findByRandomIdAndEmail(id, email),
          AppError.BadRequestError("password.reset.error.invalid")
        )
        _ <- EitherT.cond[Future][AppError, Unit](
          pwdReset.validUntil.isAfter(DateTime.now()),
          (),
          AppError.BadRequestError("password.reset.error.expires")
        )
        user <- EitherT.fromOptionF[Future, AppError, User](
          env.dataStore.userRepo.findById(pwdReset.user),
          AppError.BadRequestError("password.reset.error.unknown.user")
        )
        _ <- EitherT.cond[Future][AppError, Unit](
          password == confirmPassword,
          (),
          AppError.EntityConflict("Passwords matching")
        )
        _ <- EitherT.liftF[Future, AppError, Boolean](
          env.dataStore.userRepo.save(
            user.copy(password = BCrypt.hashpw(password, BCrypt.gensalt()).some)
          )
        )

      } yield Ok(Json.obj("done" -> true)))
        .leftMap(_.render())
        .merge
    }

  def checkLdapConnection() =
    DaikokuAction.async(parse.json) { ctx =>
      if ((ctx.request.body \ "user").isDefined) {
        val username = (ctx.request.body \ "user" \ "username").as[String]
        val password = (ctx.request.body \ "user" \ "password").as[String]

        LdapConfig.fromJson((ctx.request.body \ "config").as[JsValue]) match {
          case Left(_) =>
            FastFuture.successful(
              BadRequest(Json.obj("error" -> "bad auth. module. config"))
            )
          case Right(config) =>
            LdapSupport.bindUser(
              username,
              password,
              ctx.tenant,
              env,
              Some(config)
            ) match {
              case Left(err) =>
                FastFuture.successful(
                  Ok(Json.obj("works" -> false, "error" -> err))
                )
              case Right(_) =>
                FastFuture.successful(Ok(Json.obj("works" -> true)))
            }
        }
      } else {
        LdapConfig.fromJson(ctx.request.body) match {
          case Left(_) =>
            FastFuture.successful(
              BadRequest(Json.obj("error" -> "bad auth. module. config"))
            )
          case Right(config) =>
            LdapSupport
              .checkConnection(config)
              .leftMap(err =>
                Ok(Json.obj("works" -> false, "error" -> err.getErrorMessage()))
              )
              .map(_ => Ok(Json.obj("works" -> true)))
              .merge
        }
      }
    }

  def checkOauthConnection() =
    DaikokuAction.async(parse.json) { ctx =>
      OAuth2Config.fromJson(ctx.request.body) match {
        case Left(_) =>
          FastFuture.successful(
            BadRequest(Json.obj("error" -> "bad auth. module. config"))
          )
        case Right(config) =>
          OAuth2Support
            .checkConnection(config)
            .leftMap(err =>
              Ok(Json.obj("works" -> false, "error" -> err.getErrorMessage()))
            )
            .map(_ => Ok(Json.obj("works" -> true)))
            .merge
      }
    }

  def fetchOauthConfiguration() =
    DaikokuAction.async(parse.json) { ctx =>
      val clientId = (ctx.request.body \ "clientId").asOpt[String]
      val clientSecret = (ctx.request.body \ "clientSecret").asOpt[String]

      (ctx.request.body \ "url").asOpt[String] match {
        case None =>
          BadRequest(Json.obj("error" -> "please provide a url")).future
        case Some(url) =>
          implicit val r: Request[JsValue] = ctx.request
          OAuth2Support
            .getConfiguration(url, clientId, clientSecret, ctx.tenant)
            .leftMap(_.render())
            .map(config => Ok(config.asJson))
            .merge
      }
    }

  def verifyCode(token: Option[String], code: Option[String]) =
    DaikokuTenantAction.async { ctx =>
      (token, code) match {
        case (Some(token), Some(code)) =>
          env.dataStore.userRepo
            .queryOne(
              s"SELECT content FROM ${env.dataStore.userRepo.tableName} " +
                "WHERE content->'twoFactorAuthentication'->>'token' = $1 LIMIT 1",
              Seq(token)
            )
            .flatMap {
              case Some(user) if user.twoFactorAuthentication.isDefined =>
                val totp = new TimeBasedOneTimePasswordGenerator()
                val now = Instant.now()
                val later = now.plus(totp.getTimeStep)

                val decodedKey = Base64.getDecoder.decode(
                  user.twoFactorAuthentication.get.secret
                )
                val key =
                  new SecretKeySpec(decodedKey, 0, decodedKey.length, "AES")

                if (
                  code == totp.generateOneTimePassword(key, now).toString ||
                  code == totp.generateOneTimePassword(key, later).toString
                )
                  createSession(
                    LocalLoginConfig
                      .fromJsons(ctx.tenant.authProviderSettings)
                      .sessionMaxAge,
                    user,
                    ctx.request,
                    ctx.tenant
                  )
                else
                  FastFuture.successful(
                    BadRequest(Json.obj("error" -> "Invalid code"))
                  )
              case _ =>
                FastFuture.successful(
                  BadRequest(Json.obj("error" -> "Invalid token"))
                )
            }
        case (_, _) =>
          FastFuture.successful(
            BadRequest(Json.obj("error" -> "Missing parameters"))
          )
      }
    }

  def reset2fa() =
    DaikokuTenantAction.async(parse.json) { ctx =>
      (ctx.request.body \ "backupCodes").asOpt[String] match {
        case None =>
          FastFuture.successful(
            BadRequest(Json.obj("error" -> "Missing body fields"))
          )
        case Some(backupCodes) =>
          env.dataStore.userRepo
            .queryOne(
              s"SELECT content FROM ${env.dataStore.userRepo.tableName} " +
                "WHERE content->'twoFactorAuthentication'->>'backupCodes' = $1 LIMIT 1",
              Seq(backupCodes)
            )
            .flatMap {
              case Some(user) =>
                user.twoFactorAuthentication match {
                  case None =>
                    FastFuture.successful(
                      BadRequest(
                        Json.obj("error" -> "2FA not enabled on this account")
                      )
                    )
                  case Some(auth) =>
                    if (auth.backupCodes != backupCodes)
                      FastFuture.successful(
                        BadRequest(Json.obj("error" -> "Wrong backup codes"))
                      )
                    else
                      env.dataStore.userRepo
                        .save(user.copy(twoFactorAuthentication = None))
                        .flatMap {
                          case false =>
                            FastFuture.successful(
                              BadRequest(
                                Json.obj(
                                  "error" -> "Something happens when updating user"
                                )
                              )
                            )
                          case true =>
                            FastFuture.successful(
                              Ok(
                                Json.obj(
                                  "message" -> "2FA successfully disabled - You can now login"
                                )
                              )
                            )
                        }
                }
              case _ =>
                FastFuture.successful(
                  NotFound(Json.obj("error" -> "User not found"))
                )
            }
      }
    }
}
