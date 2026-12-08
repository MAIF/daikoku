package fr.maif.daikoku.env

import cats.data.OptionT
import cats.implicits.catsSyntaxOptionId
import fr.maif.daikoku.domain.Tenant.getCustomizationCmsPage
import fr.maif.daikoku.domain.*
import fr.maif.daikoku.domain.json.{ApiDocumentationPageFormat, ApiFormat, ApiSubscriptionFormat, SeqApiDocumentationDetailPageFormat, TeamFormat, TeamIdFormat, TenantFormat, TenantIdFormat, UserFormat}
import fr.maif.daikoku.logger.AppLogger
import fr.maif.daikoku.utils.{IdGenerator, OtoroshiClient}
import org.apache.pekko.Done
import org.apache.pekko.http.scaladsl.util.FastFuture
import org.apache.pekko.stream.Materializer
import org.apache.pekko.stream.scaladsl.{Sink, Source}
import org.joda.time.DateTime
import play.api.{Logger, MarkerContext}
import play.api.libs.json.*
import fr.maif.daikoku.services.CmsPage
import fr.maif.daikoku.storage.DataStore

import scala.concurrent.{ExecutionContext, Future}
import scala.util.{Failure, Success, Try}

final class EvolutionLogger(version: => String) {
  private val underlying = Logger("evolution")

  def info(message: => String)(implicit mc: MarkerContext): Unit =
    underlying.info(s"[$version] $message")

  def warn(message: => String)(implicit mc: MarkerContext): Unit =
    underlying.warn(s"[$version] $message")

  def debug(message: => String)(implicit mc: MarkerContext): Unit =
    underlying.debug(s"[$version] $message")

  def error(message: => String)(implicit mc: MarkerContext): Unit =
    underlying.error(s"[$version] $message")

  def error(message: => String, cause: => Throwable)(implicit mc: MarkerContext): Unit =
    underlying.error(s"[$version] $message", cause)
}

sealed trait EvolutionScript {
  def version: String
  def description: String

  val logger = new EvolutionLogger(version)

  def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done]
  def run(
      maybeId: Option[DatastoreId],
      dataStore: DataStore,
      otoroshiClient: OtoroshiClient
  )(implicit mat: Materializer, ec: ExecutionContext): Future[Done] =
    val start = System.currentTimeMillis()
    logger.info(s"begin - $description")
    script(maybeId, dataStore, mat, ec, otoroshiClient)
}

object evolution_102 extends EvolutionScript {
  override def version: String = "1.0.2"
  override def description: String = s"first evolution"
  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        maybeId: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec
      dataStore.apiRepo
        .forAllTenant()
        .streamAllRaw()
        .filter(value =>
          (value \ "possibleUsagePlans")
            .as[JsArray]
            .value
            .exists(plan =>
              (plan \ "otoroshiTarget" \ "serviceGroup")
                .asOpt[String]
                .isDefined
            )
        )
        .mapAsync(10) { value =>
          val usagePlans = (value \ "possibleUsagePlans").as[JsArray]
          val newPlans = usagePlans.value.map(plan => {
            val oldGroupValue =
              (plan \ "otoroshiTarget" \ "serviceGroup").asOpt[String]

            if (oldGroupValue.isDefined) {
              val oldOtoroshiTarget = (plan \ "otoroshiTarget").as[JsObject]
              val maybeOtoroshiTarget = oldOtoroshiTarget - "serviceGroup" ++
                Json.obj(
                  "authorizedEntities" -> Json.obj(
                    "groups" -> JsArray(Seq(JsString(oldGroupValue.get))),
                    "services" -> JsArray()
                  )
                )
              plan.as[JsObject] ++ Json
                .obj("otoroshiTarget" -> maybeOtoroshiTarget)
            } else {
              plan
            }
          })
          val goodApi = value
            .as[JsObject] ++ Json.obj("possibleUsagePlans" -> JsArray(newPlans))

          dataStore.apiRepo
            .forAllTenant()
            .saveRaw((goodApi \ "_id").as[String], goodApi)
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_150 extends EvolutionScript {
  override def version: String = "1.5.0"
  override def description: String = s"Set isDefault at true on all api"
  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        maybeId: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      dataStore.apiRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(10) { value =>
          ApiFormat.reads(value) match {
            case JsSuccess(api, _) =>
              dataStore.apiRepo
                .forAllTenant()
                .save(api.copy(isDefault = true))
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_151 extends EvolutionScript {
  override def version: String = "1.5.1"
  override def description: String = s"Convert unlogged home to CMS format"
  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      dataStore.tenantRepo
        .streamAllRaw()
        .mapAsync(10) { value =>
          val homePageVisible = (value \ "style" \ "homePageVisible")
            .asOpt[Boolean]
            .getOrElse(false)

          TenantFormat.reads(value) match {
            case JsSuccess(tenant, _) =>
              tenant.style match {
                case Some(value) =>
                  dataStore.cmsRepo
                    .findByPath(tenant.id, "/")
                    .map {
                      case Some(_) => FastFuture.successful(())
                      case None =>
                        val homeId = IdGenerator.token(32)
                        dataStore.cmsRepo
                          .forTenant(tenant)
                          .save(
                            CmsPage(
                              id = CmsPageId(homeId),
                              tenant = tenant.id,
                              visible = homePageVisible,
                              authenticated = false,
                              name = "Old unlogged home",
                              forwardRef = None,
                              tags = List(),
                              metadata = Map(),
                              contentType = "text/html",
                              body =
                                if (value.unloggedHome.nonEmpty)
                                  value.unloggedHome
                                else "<!DOCTYPE html><html><head></head><body><h1>Home page</h1><a href=\"/apis\">Back office</a></body></html>",
                              path = Some("/"),
                              lastPublishedDate = Some(DateTime.now())
                            )
                          )
                    }
                case None => FastFuture.successful(())
              }
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_155 extends EvolutionScript {
  override def version: String = "1.5.5"
  override def description: String = s"Rewrite all _humanReadableId - sorry for the inconvenience caused"
  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      val userSource = dataStore.userRepo
        .streamAllRaw()
        .mapAsync(10) { value =>
          UserFormat.reads(value) match {
            case JsSuccess(v, _) =>
              dataStore.userRepo
                .save(v)
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }
      val tenantSource = dataStore.tenantRepo
        .streamAllRaw()
        .mapAsync(10) { value =>
          TenantFormat.reads(value) match {
            case JsSuccess(v, _) =>
              dataStore.tenantRepo
                .save(v)
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }
      val teamSource = dataStore.teamRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(10) { value =>
          TeamFormat.reads(value) match {
            case JsSuccess(v, _) =>
              dataStore.teamRepo
                .forAllTenant()
                .save(v)
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }
      val apiSource = dataStore.apiRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(10) { value =>
          ApiFormat.reads(value) match {
            case JsSuccess(v, _) =>
              dataStore.apiRepo
                .forAllTenant()
                .save(v)
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }

      val repos = Seq(
        userSource,
        tenantSource,
        teamSource,
        apiSource
      )

      Source(repos)
        .flatMapConcat(x => x)
        .runWith(Sink.ignore)(using mat)

    }
}

object evolution_157 extends EvolutionScript {

  import cats.data.OptionT
  import cats.implicits._
  override def version: String = "1.5.7"
  override def description: String = s"sync all subscriptions metadata with associated plan metadata"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        otoroshiClient: OtoroshiClient
    ) => {

      implicit val execContext: ExecutionContext = ec

      val subscriptionRepo = dataStore.apiSubscriptionRepo.forAllTenant()

      val source = Source
        .future(
          dataStore.queryRaw(
            s"SELECT content FROM ${subscriptionRepo.tableName} " +
              "WHERE content->>'_deleted' = 'false'",
            "content"
          )
        )
        .flatMapConcat(rows => Source(rows.toList))
        .mapAsync(10) { value =>
          ApiSubscriptionFormat.reads(value) match {
            case JsSuccess(sub, _) =>
              logger.info(
                s"begin sync of ${sub.id} with api ${sub.api.asJson}"
              )

              dataStore
                .queryOneRaw(
                  s"SELECT content FROM ${dataStore.apiRepo.forAllTenant().tableName} " +
                    "WHERE content->>'_tenant' = $1 AND _id = $2",
                  "content",
                  Seq(sub.tenant.value, sub.api.value)
                )
                .map {
                  case Some(api) =>
                    (api \ "possibleUsagePlans")
                      .asOpt[JsArray]
                      .map(_.value)
                      .flatMap(
                        _.find(pp => (pp \ "_id").as[String] == sub.plan.value)
                      )
                      .flatMap(pp =>
                        (pp \ "otoroshiTarget" \ "otoroshiSettings")
                          .asOpt[String]
                      )
                  case None => None
                }
                .flatMap {
                  case Some(otoSettingsId) =>
                    (for {
                      api <- OptionT(
                        dataStore.queryOneRaw(
                          s"SELECT content FROM ${dataStore.apiRepo.forAllTenant().tableName} " +
                            "WHERE content->>'_tenant' = $1 AND _id = $2",
                          "content",
                          Seq(sub.tenant.value, sub.api.value)
                        )
                      )
                      tenant <- OptionT(
                        dataStore.tenantRepo
                          .findById(
                            (api \ "_tenant").as[String]
                          )
                      )
                      otoSettings <- OptionT.fromOption[Future](
                        tenant.otoroshiSettings
                          .find(o => o.id.value == otoSettingsId)
                      )

                      legacyClientId = (value \ "apiKey" \ "clientId")
                        .as[String]
                      realApk <- OptionT.liftF(
                        otoroshiClient
                          .getApikey(legacyClientId)(using otoSettings)
                      )

                      metadata =
                        realApk
                          .leftMap(_ => Json.obj())
                          .map(apk =>
                            JsObject(
                              (apk.metadata.filterNot(i =>
                                i._1.startsWith("daikoku_")
                              ) -- sub.customMetadata
                                .flatMap(_.asOpt[Map[String, String]])
                                .getOrElse(Map.empty[String, String])
                                .keys).view.mapValues(i => JsString(i)).toSeq
                            )
                          )
                          .merge
                      _ = logger.info(
                        s"${sub.id} :: api ${(api \ "_id").as[String]} with metadata ${metadata}"
                      )
                      _ <- OptionT.liftF(
                        dataStore.apiSubscriptionRepo
                          .forTenant(sub.tenant)
                          .save(sub.copy(metadata = Some(metadata)))
                      )
                    } yield ()).value
                  case _ =>
                    logger.info(s"[${sub.id}] :: no possible usage plans")
                    FastFuture.successful(())
                }

            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }

      source
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_157_b extends EvolutionScript {
  override def version: String = "1.5.7_b"
  override def description: String = s"rewrite api documentation & doc.humanReadableId"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val execContext: ExecutionContext = ec

      val apiRepo = dataStore.apiRepo.forAllTenant()

      val rewriteApiDocSource = Source
        .future(
          dataStore.queryRaw(
            s"SELECT content FROM ${apiRepo.tableName} " +
              "WHERE content->>'_deleted' = 'false'",
            "content"
          )
        )
        .flatMapConcat(rows => Source(rows.toList))
        .mapAsync(10) { value =>
          val apiId = ApiId((value \ "_id").as[String])
          val doc = (value \ "documentation").as[JsObject]
          val oldPages = (doc \ "pages").as[Seq[String]]
          val tenantId = TenantId((value \ "_tenant").as[String])
          val newPages: Future[Seq[ApiDocumentationDetailPage]] =
            Future.sequence(
              oldPages.map(page =>
                dataStore.apiDocumentationPageRepo
                  .forTenant(tenantId)
                  .findById(page)
                  .map {
                    case Some(p) =>
                      ApiDocumentationDetailPage(
                        id = p.id,
                        title = p.title,
                        children = Seq.empty
                      )
                    case None =>
                      ApiDocumentationDetailPage(
                        id = ApiDocumentationPageId(page),
                        title = "",
                        children = Seq.empty
                      )
                  }
              )
            )

          newPages.flatMap(n => {
            val repo = dataStore.apiRepo.forTenant(tenantId)
            repo.execute(
              s"UPDATE ${repo.tableName} " +
                "SET content = jsonb_set(content, '{documentation}', " +
                "  $3::jsonb) " +
                "WHERE content->>'_tenant' = $1 AND _id = $2",
              Seq(
                tenantId.value,
                apiId.value,
                Json.stringify(
                  doc ++ Json.obj(
                    "pages" -> SeqApiDocumentationDetailPageFormat.writes(n)
                  )
                )
              )
            )
          })
        }

      val recalcDocHumanReadableIdSource = dataStore.apiDocumentationPageRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(10) { value =>
          ApiDocumentationPageFormat.reads(value) match {
            case JsSuccess(v, _) =>
              dataStore.apiDocumentationPageRepo
                .forAllTenant()
                .save(v)
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(s"$errors")
              )
          }
        }

      Source(Seq(rewriteApiDocSource, recalcDocHumanReadableIdSource))
        .flatMapConcat(x => x)
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_157_c extends EvolutionScript {
  override def version: String = "1.5.7_c"
  override def description: String = s"remove all team.subscriptions"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val execContext: ExecutionContext = ec

      val repo = dataStore.teamRepo.forAllTenant()
      val eventualLong = repo.execute(
        s"UPDATE ${repo.tableName} SET content = content - 'subscriptions'"
      )

      Source
        .future(eventualLong)
        .runWith(Sink.ignore)(using mat)

    }
}

object evolution_1612_a extends EvolutionScript {
  override def version: String = "16.1.2_a"
  override def description: String = s"set is default to true"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] = {
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) =>
      {
        implicit val execContext: ExecutionContext = ec

        val future: Future[Long] = for {
          apiWithParents <-
            dataStore.queryString(
              s"SELECT content->>'parent' AS parent FROM ${dataStore.apiRepo.forAllTenant().tableName} " +
                "WHERE content->>'_deleted' = 'false' " +
                "AND content->>'parent' IS NOT NULL " +
                "AND content->>'isDefault' = 'true'",
              "parent"
            )
          parents = apiWithParents.distinct
          res <- {
            val repo = dataStore.apiRepo.forAllTenant()
            repo.execute(
              s"UPDATE ${repo.tableName} " +
                "SET content = jsonb_set(content, '{isDefault}', 'true'::jsonb) " +
                "WHERE content->>'parent' IS NULL " +
                "AND NOT (_id = ANY($1::text[]))",
              Seq(parents.toArray)
            )
          }
        } yield res

        Source
          .future(future)
          .runWith(Sink.ignore)(using mat)

      }
  }
}

object evolution_1612_b extends EvolutionScript {
  override def version: String = "16.1.2_b"
  override def description: String = s"flag all team as unverified"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] = {
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) =>
      {
        implicit val execContext: ExecutionContext = ec

        val repo = dataStore.teamRepo.forAllTenant()
        val eventualLong = repo
          .execute(
            s"UPDATE ${repo.tableName} " +
              "SET content = content || '{\"verified\": true}' " +
              "WHERE content->>'type' IN ('Personal', 'Admin')"
          )
          .flatMap(_ =>
            repo.execute(
              s"UPDATE ${repo.tableName} " +
                "SET content = content || '{\"verified\": false}' " +
                "WHERE content->>'type' = 'Organization'"
            )
          )

        Source
          .future(eventualLong)
          .runWith(Sink.ignore)(using mat)

      }
  }
}

object evolution_1612_c extends EvolutionScript {
  override def version: String = "16.1.2_c"
  override def description: String = s"add routes in authorized entities"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] = {
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) =>
      {
        implicit val execContext: ExecutionContext = ec

        dataStore.apiRepo
          .forAllTenant()
          .streamAllRaw()
          .mapAsync(10)(jsValue => {
            val plans = (jsValue \ "possibleUsagePlans")
              .as[JsArray]
              .value
              .map(plan => {
                val maybeOtoroshiTarget =
                  (plan \ "otoroshiTarget").asOpt[JsObject]

                val maybeAuthorizedEntities = maybeOtoroshiTarget
                  .flatMap(target => {
                    val maybeAuthorizedEntities =
                      (target \ "authorizedEntities").asOpt[JsObject]

                    maybeAuthorizedEntities
                      .map(entities => entities + ("routes" -> Json.arr()))
                  })

                val updatedOtorohiTarget = maybeOtoroshiTarget.map(
                  _ + ("authorizedEntities" -> maybeAuthorizedEntities
                    .getOrElse(JsNull))
                )

                plan.as[JsObject] + ("otoroshiTarget" -> updatedOtorohiTarget
                  .getOrElse(JsNull))
              })

            val goodApi =
              jsValue.as[JsObject] ++ Json.obj("possibleUsagePlans" -> plans)
            dataStore.apiRepo
              .forAllTenant()
              .saveRaw((goodApi \ "_id").as[String], goodApi)
          })
          .runWith(Sink.ignore)(using mat)
      }
  }
}

object evolution_1613 extends EvolutionScript {
  override def version: String = "16.1.3"
  override def description: String = s"Update Apis to add property state & update all subscription process"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val executionContext: ExecutionContext = ec

      val source = dataStore.apiRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(1) { value =>
          val state =
            if ((value \ "published").asOpt[Boolean].getOrElse(false)) {
              ApiState.Published
            } else {
              ApiState.Created
            }
          val plans = (value \ "possibleUsagePlans")
            .as[JsArray]
            .value

          val updatedPlans = plans.map(oldPlan => {
            val subscriptionProcess =
              (oldPlan \ "subscriptionProcess").asOpt[String] match {
                case Some("Manual") =>
                  Seq(
                    ValidationStep
                      .TeamAdmin(
                        id = IdGenerator.token(32),
                        team = (value \ "team").as(using TeamIdFormat)
                      )
                  )
                case _ => Seq.empty
              }

            oldPlan.as[JsObject] ++ Json
              .obj(
                "subscriptionProcess" -> json.SeqValidationStepFormat
                  .writes(subscriptionProcess)
              )
          })

          val updatedApi = value.as[JsObject] ++ Json.obj(
            "state" -> state.name,
            "possibleUsagePlans" -> JsArray(updatedPlans)
          )

          dataStore.apiRepo
            .forAllTenant()
            .saveRaw((updatedApi \ "_id").as[String], updatedApi)
          // FIXME can't get errors ?
        }

      source
        .runWith(Sink.ignore)(using mat)

    }
}

object evolution_1613_b extends EvolutionScript {
  override def version: String = "16.1.3_b"
  override def description: String = s"Update SubscriptionDemands notifications to real subscriptions demand"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      implicit val executionContext: ExecutionContext = ec

      val notificationRepo = dataStore.notificationRepo.forAllTenant()

      Source
        .future(
          dataStore.queryRaw(
            s"SELECT content FROM ${notificationRepo.tableName} " +
              "WHERE content->'action'->>'type' = 'ApiSubscription' " +
              "AND content->'status'->>'status' = 'Pending' " +
              "AND content->>'_deleted' = 'false'",
            "content"
          )
        )
        .flatMapConcat(rows => Source(rows.toList))
        .mapAsync(1) { value =>
          val tenant = (value \ "_tenant").as(using json.TenantIdFormat)
          val action = (value \ "action").as[JsObject]
          val sender = (value \ "sender")
            .asOpt(using json.UserFormat)
            .map(_.asNotificationSender)
            .getOrElse(
              (value \ "sender").as(using json.NotificationSenderFormat)
            )
          val date = (value \ "date").as(using json.DateTimeFormat)
          val apiId = (action \ "api").as(using json.ApiIdFormat)
          val planId = (action \ "plan").as(using json.UsagePlanIdFormat)
          val teamId = (value \ "team").as(using json.TeamIdFormat)
          val motivation = (action \ "motivation")
            .asOpt[String]
            .map(m => Json.obj("motivation" -> m))

          (for {
            api <- OptionT(
              dataStore.queryOneRaw(
                s"SELECT content FROM ${dataStore.apiRepo.forAllTenant().tableName} " +
                  "WHERE _id = $1",
                "content",
                Seq(apiId.value)
              )
            )
            plan <- OptionT.fromOption[Future](
              (api \ "possibleUsagePlans")
                .as[JsArray]
                .value
                .find(plan => (plan \ "_id").as[String] == planId.value)
            )
            demand = SubscriptionDemand(
              id = DemandId(IdGenerator.token),
              tenant = tenant,
              api = apiId,
              plan = (plan \ "_id").as(using json.UsagePlanIdFormat),
              steps = (plan \ "subscriptionProcess")
                .as(using json.SeqValidationStepFormat)
                .map(step =>
                  WorkflowStep(
                    id = WorkflowStepId(IdGenerator.token),
                    state = WorkflowState.InProgress,
                    step = step
                  )
                ),
              state = WorkflowState.InProgress,
              team = teamId,
              from = sender.id.get,
              date = date,
              motivation = motivation,
              keyring = None
            )
            _ <- OptionT.liftF(
              dataStore.subscriptionDemandRepo
                .forTenant(demand.tenant)
                .save(demand)
            )
            notif = Notification(
              id = (value \ "_id").as(using json.NotificationIdFormat),
              tenant = tenant,
              team = teamId.some,
              sender = sender,
              date = date,
              notificationType = NotificationType.AcceptOrReject,
              status =
                (value \ "status").as(using json.NotificationStatusFormat),
              action = NotificationAction.ApiSubscriptionDemand(
                api = apiId,
                plan = planId,
                team = teamId,
                demand = demand.id,
                step = demand.steps.head.id,
                keyring = None,
                motivation = (action \ "motivation").asOpt[String]
              )
            )
            result <- OptionT.liftF(
              dataStore.notificationRepo.forTenant(demand.tenant).save(notif)
            )
          } yield ()).value
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_1630 extends EvolutionScript {
  override def version: String = "16.3.0"
  override def description: String = s"extract all usage plan to new table usage_plans"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val executionContext: ExecutionContext = ec
      implicit val materializer: Materializer = mat

      dataStore.apiRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(5)(api => {
          logger.debug(
            s"### Begin evolution for ${(api \ "name").as[String]}"
          )
          val oldPlans = (api \ "possibleUsagePlans").as[JsArray].value

          val updatedOldPlans = oldPlans
            .map(plan =>
              plan.as[JsObject] ++ Json.obj(
                "_id" -> IdGenerator.token(32),
                "_oldId" -> (plan \ "_id").as[String],
                "_tenant" -> (api \ "_tenant").as[String],
                "_deleted" -> false
              )
            )

          val plans = json.SeqUsagePlanFormat
            .reads(JsArray(updatedOldPlans))
            .getOrElse(Seq.empty)

          val updatedRawApi = api
            .as[JsObject] + ("possibleUsagePlans" -> json.SeqUsagePlanIdFormat
            .writes(plans.map(_.id)))

          json.ApiFormat.reads(updatedRawApi) match {
            case JsSuccess(updatedApi, _) =>
              for {
                _ <-
                  dataStore.usagePlanRepo
                    .forTenant(updatedApi.tenant)
                    .insertMany(plans)
                _ <- Future.sequence(updatedOldPlans.map(p => {
                  val _id = (p \ "_id").as[String]
                  val oldId = (p \ "_oldId").as[String]
                  val apiId = (api \ "_id").as[String]

                  for {
                    s <- {
                      val repo =
                        dataStore.apiSubscriptionRepo.forAllTenant()
                      repo.execute(
                        s"UPDATE ${repo.tableName} " +
                          "SET content = jsonb_set(content, '{plan}', " +
                          "  to_jsonb($1::text)) " +
                          "WHERE content->>'plan' = $2 " +
                          "AND content->>'api' = $3",
                        Seq(_id, oldId, apiId)
                      )
                    }
                    n <-
                      dataStore.notificationRepo
                        .forAllTenant()
                        .execute(
                          query = s"""
                            |UPDATE notifications
                            |     SET content = jsonb_set(content, '{action,plan}', to_jsonb($$1::text))
                            |     WHERE content->'action'->>'plan' = $$2
                            |""".stripMargin,
                          params = Seq(_id, oldId)
                        )
                    s <-
                      dataStore.subscriptionDemandRepo
                        .forAllTenant()
                        .execute(
                          query = s"""
                            |UPDATE subscription_demands
                            |     SET content = jsonb_set(content, '{plan}', to_jsonb($$1::text))
                            |     WHERE content->>'plan' = $$2
                            |""".stripMargin,
                          params = Seq(_id, oldId)
                        )

                  } yield logger.debug(
                    s"$s apiSubscription and $n notification & $s subscriptionDemand updated for plan ${_id}"
                  )
                }))
                _ <-
                  dataStore.apiRepo
                    .forTenant(updatedApi.tenant)
                    .save(updatedApi)
              } yield FastFuture.successful(true)
            case JsError(errors) =>
              FastFuture.successful(
                logger.error(
                  s"wrong api format ${Json
                      .stringify(updatedRawApi)} -- $errors"
                )
              )
          }
        })
        .runWith(Sink.ignore)
    }
}

object evolution_1634 extends EvolutionScript {
  override def version: String = "16.3.4"
  override def description: String = s"update all consumptions to set state"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val executionContext: ExecutionContext = ec
      implicit val materializer: Materializer = mat

      dataStore.consumptionRepo
        .forAllTenant()
        .streamAllRaw()
        .mapAsync(10)(consumption => {
          (consumption \ "state")
            .asOpt(using json.ApiKeyConsumptionStateFormat) match {
            case Some(_) => FastFuture.successful(())
            case None =>
              val from = (consumption \ "from").as(using json.DateTimeFormat)
              val to = (consumption \ "to").as(using json.DateTimeFormat)
              val id = (consumption \ "_id").as[String]

              val state =
                if (from.plusDays(1).equals(to))
                  ApiKeyConsumptionState.Completed
                else
                  ApiKeyConsumptionState.InProgress

              dataStore.consumptionRepo
                .forAllTenant()
                .saveRaw(
                  id,
                  consumption.as[
                    JsObject
                  ] + ("state" -> json.ApiKeyConsumptionStateFormat
                    .writes(state))
                )
          }
        })
        .runWith(Sink.ignore)
    }
}

object evolution_1750 extends EvolutionScript {
  override def version: String = "17.5.0"
  override def description: String = s"create cms api"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      implicit val executionContext: ExecutionContext = ec

      for {
        tenants <- dataStore.tenantRepo.findAll()
        _ <- Future.sequence(
          tenants.map(tenant =>
            dataStore.teamRepo
              .findAdminTeam(tenant.id)
              .flatMap(team => {
                if (team.isDefined) {
                  val (cmsApi, cmsPlan) = ApiTemplate.cmsApi(team.get, tenant)

                  Future.sequence(
                    Seq(
                      dataStore.apiRepo
                        .forTenant(tenant.id)
                        .save(cmsApi),
                      dataStore.usagePlanRepo
                        .forTenant(tenant.id)
                        .save(cmsPlan)
                    )
                  )
                } else {
                  Future.successful(())
                }
              })
          )
        )
      } yield {
        Done
      }
    }
}

object evolution_1820 extends EvolutionScript {
  override def version: String = "18.2.0"
  override def description: String = s"update plan.customName since it is mandatory value"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val executionContext: ExecutionContext = ec

      def getOldTypeOfPlan(rawPlan: JsValue): (String, JsValue, JsValue) = {
        logger.debug(
          s"get type for ${Json.stringify(rawPlan)}"
        )

        (rawPlan \ "customName").asOpt[String] match {
          case Some(name) =>
            (
              name,
              (rawPlan \ "currency")
                .asOpt[JsValue]
                .getOrElse(JsNull)
                .as[JsValue],
              (rawPlan \ "billingDuration")
                .asOpt[JsValue]
                .getOrElse(JsNull)
                .as[JsValue]
            )
          case None if (rawPlan \ "maxPerMonth").asOpt[Long].isEmpty =>
            (
              "Free without quotas",
              JsNull,
              JsNull
            )
          case None
              if (rawPlan \ "costPerMonth")
                .asOpt[Long]
                .isEmpty && (rawPlan \ "maxPerMonth").asOpt[Long].nonEmpty =>
            (
              "Free with quotas",
              JsNull,
              JsNull
            )
          case None
              if (rawPlan \ "maxPerMonth")
                .asOpt[Long]
                .nonEmpty && (rawPlan \ "costPerRequest").asOpt[Long].isEmpty =>
            (
              "Quotas with limits",
              (rawPlan \ "currency").as[JsValue],
              (rawPlan \ "billingDuration").as[JsValue]
            )
          case None
              if (rawPlan \ "maxPerMonth")
                .asOpt[Long]
                .nonEmpty && (rawPlan \ "costPerRequest")
                .asOpt[Long]
                .nonEmpty =>
            (
              "Quotas without limits",
              (rawPlan \ "currency").as[JsValue],
              (rawPlan \ "billingDuration").as[JsValue]
            )
          case None if (rawPlan \ "maxPerMonth").asOpt[Long].nonEmpty =>
            (
              "Pay per use",
              (rawPlan \ "currency").as[JsValue],
              (rawPlan \ "billingDuration").as[JsValue]
            )
          case _ =>
            logger.error(
              s"no type found :: ${Json.prettyPrint(rawPlan)}"
            )
            (
              (rawPlan \ "customName").asOpt[String].getOrElse("--"),
              JsNull,
              JsNull
            )
        }
      }

      dataStore.usagePlanRepo
        .forAllTenant()
        .streamAllRaw()
        .map(rawPlan => {
          val (customName, currency, billingDuration) =
            getOldTypeOfPlan(rawPlan)
          val patchedJson = rawPlan.as[JsObject] ++ Json.obj(
            "customName" -> customName,
            "currency" -> currency,
            "billingDuration" -> billingDuration
          )
          json.UsagePlanFormat
            .reads(
              patchedJson
            ) match {
            case JsSuccess(plan, _) => plan
            case JsError(errors) =>
              logger.error(
                s"failed to parse plan: $errors\nRaw JSON: $patchedJson"
              )
              throw new RuntimeException(s"Failed to parse plan: $errors")
          }
        })
        .mapAsync(10)(plan => {
          dataStore.usagePlanRepo.forAllTenant().save(plan)
        })
        .runWith(Sink.ignore)(using mat)
        .andThen {
          case Success(_) =>
            logger.debug(s"completed successfully")
          case Failure(e) =>
            logger.error(s"failed with error", e)
        }
    }
}

object evolution_1830 extends EvolutionScript {
  override def version: String = "18.3.0"
  override def description: String = s"update tenants to use cms pages"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {

      implicit val executionContext: ExecutionContext = ec

      dataStore.tenantRepo
        .streamAllRaw()
        .map(rawTenant => {
          val tenantId = (rawTenant \ "_id").as(using TenantIdFormat)
          val oldCss = (rawTenant \ "style" \ "css").as[String]
          val oldTheme = (rawTenant \ "style" \ "colorTheme").as[String]
          val oldJs = (rawTenant \ "style" \ "js").as[String]

          val cssPage =
            getCustomizationCmsPage(tenantId, "style", "text/css", oldCss)
          val colorThemePage = getCustomizationCmsPage(
            tenantId,
            "color-theme",
            "text/css",
            oldTheme
          )
          val jsPage = getCustomizationCmsPage(
            tenantId,
            "script",
            "text/javascript",
            oldJs
          )

          val _tenant = json.TenantFormat.reads(
            rawTenant.as[JsObject]
              ++ Json.obj(
                "style" -> json.DaikokuStyleFormat
                  .reads(
                    (rawTenant \ "style").as[JsObject]
                      ++ Json.obj(
                        "cssCmsPage" -> cssPage.id.value,
                        "jsCmsPage" -> jsPage.id.value,
                        "colorThemeCmsPage" -> colorThemePage.id.value
                      )
                  )
                  .get
                  .asJson
              )
          )

          val tenant = Try {
            _tenant
          } recover { case e =>
            logger.error(e.getMessage, e)
            JsError(e.getMessage)
          } get

          (tenant.get, cssPage, colorThemePage, jsPage)
        })
        .mapAsync(1)(tuple => {
          logger.debug(
            s"save ${tuple._2.id.value} - ${tuple._2.id.value} - ${tuple._2.id.value}"
          )
          for {
            _ <- dataStore.cmsRepo.forTenant(tuple._1).save(tuple._2)
            _ <- dataStore.cmsRepo.forTenant(tuple._1).save(tuple._3)
            _ <- dataStore.cmsRepo.forTenant(tuple._1).save(tuple._4)
            _ <- dataStore.tenantRepo.save(tuple._1)
          } yield ()
        })
        .runWith(Sink.ignore)(using mat)
        .andThen {
          case Success(_) =>
            logger.debug(s"completed successfully")
          case Failure(e) =>
            logger.error(s"failed with error", e)
        }
    }
}

object evolution_1840_a extends EvolutionScript {
  override def version: String = "18.4.0"
  override def description: String = s"Extract form step from admin step"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec
      dataStore.usagePlanRepo
        .forAllTenant()
        .streamAllRaw()
        //        .filter(plan => (plan \ "subscriptionProcess").asOpt[JsArray].exists(_.value.nonEmpty))
        //        .filter(plan => (plan \ "subscriptionProcess").as[JsArray].value.exists(step => (step \ "type").as[String] == "teamAdmin"))
        .mapAsync(10) { plan1840 =>
          logger.info(s"evolution for plan ${(plan1840 \ "_id").as[String]}")

          // recuperer le schema et le formatter
          (plan1840 \ "subscriptionProcess")
            .as[JsArray]
            .value
            .find(step => (step \ "type").as[String] == "teamAdmin") match {
            case None =>
              val planId = (plan1840 \ "_id").as[String]
              logger.warn(
                s"no admin step found for plan $planId, migrating subscriptionProcess anyway"
              )

              val rawSteps = (plan1840 \ "subscriptionProcess").as[JsArray]

              val steps = json.SeqValidationStepFormat.reads(rawSteps) match {
                case JsSuccess(value, _) => value
                case JsError(errors) =>
                  logger.error(s"FAILED parsing steps for plan $planId")
                  logger.error(
                    s"raw subscriptionProcess: ${Json.stringify(rawSteps)}"
                  )
                  logger.error(s"errors: $errors")
                  throw new RuntimeException(s"invalid steps for plan $planId")
              }

              val newSubProcess = SubscriptionProcess(steps = steps)

              val plan = json.UsagePlanFormat.reads(
                plan1840.as[
                  JsObject
                ] + ("subscriptionProcess" -> newSubProcess.asJson)
              ) match {
                case JsSuccess(value, _) => value
                case JsError(errors) =>
                  logger.error(s"FAILED parsing plan $planId")
                  logger.error(s"errors: $errors")
                  throw new RuntimeException(s"invalid plan $planId")
              }

              dataStore.usagePlanRepo
                .forAllTenant()
                .save(plan)

            case Some(oldAdminStep) =>
              val planId = (plan1840 \ "_id").as[String]
              logger.error(
                s"ABOUT TO PROCESS plan $planId with oldAdminStep: ${Json.stringify(oldAdminStep)}"
              )
              logger.error(
                s"full subscriptionProcess: ${Json.stringify((plan1840 \ "subscriptionProcess").get)}"
              )

              val newFormStep = ValidationStep.Form(
                id = IdGenerator.token(32),
                title = "form",
                schema = (oldAdminStep \ "schema").asOpt[JsObject],
                formatter = (oldAdminStep \ "formatter").asOpt[String]
              )
              // creer le nouveau step d'admin
              logger.info(
                s"oldAdminStep raw: ${Json.stringify(oldAdminStep)}"
              )
              val rawSteps = (plan1840 \ "subscriptionProcess").as[JsArray]
              logger.info(
                s"raw subscriptionProcess for plan ${(plan1840 \ "_id").as[String]}: ${Json.stringify(rawSteps)}"
              )
              val newAdminStep =
                oldAdminStep.as(using json.ValidationStepFormat)
              // save le plan modifié
              val steps = json.SeqValidationStepFormat.reads(
                JsArray(
                  (plan1840 \ "subscriptionProcess")
                    .as[JsArray]
                    .value
                    .map(step =>
                      if ((step \ "type").as[String] == "admin")
                        newAdminStep.asJson
                      else step
                    )
                    .prepended(newFormStep.asJson)
                )
              ) match {
                case JsSuccess(value, _) => value
                case JsError(errors) =>
                  logger.error(
                    s"failed to parse steps for plan ${(plan1840 \ "_id").as[String]}: $errors"
                  )
                  throw new RuntimeException(
                    s"invalid steps for plan ${(plan1840 \ "_id").as[String]}"
                  )
              }

              val newSubProcess = SubscriptionProcess(steps = steps)

              val plan = json.UsagePlanFormat.reads(
                plan1840.as[
                  JsObject
                ] + ("subscriptionProcess" -> newSubProcess.asJson)
              ) match {
                case JsSuccess(value, _) => value
                case JsError(errors) =>
                  logger.error(
                    s"failed to parse plan ${(plan1840 \ "_id").as[String]}: $errors"
                  )
                  throw new RuntimeException(
                    s"invalid plan ${(plan1840 \ "_id").as[String]}"
                  )
              }

              dataStore.usagePlanRepo
                .forAllTenant()
                .save(plan)

          }

        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_1840_b extends EvolutionScript {
  override def version: String = "18.4.0_b"
  override def description: String = s"create account creation steps"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      implicit val _ec = ec

      dataStore.tenantRepo
        .streamAllRaw()
        .mapAsync(1) { tenant =>
          dataStore.teamRepo
            .findAdminTeam((tenant \ "_id").as(using TenantIdFormat))
            .map(t => (tenant, t))
        }
        .mapAsync(10) {
          case (tenant, maybeTeam) if maybeTeam.isDefined =>
            val formStep = ValidationStep.Form(
              id = IdGenerator.token(32),
              title = "form",
              schema = Json
                .obj(
                  "name" -> Json.obj(
                    "type" -> "string",
                    "label" -> "account.creation.form.name.label",
                    "constraints" -> Json.arr(
                      Json.obj(
                        "type" -> "required",
                        "message" -> "constraints.required.name"
                      )
                    )
                  ),
                  "email" -> Json.obj(
                    "type" -> "string",
                    "format" -> "email",
                    "label" -> "account.creation.form.email.label",
                    "constraints" -> Json.arr(
                      Json.obj(
                        "type" -> "required",
                        "message" -> "constraints.required.email"
                      )
                    )
                  ),
                  "password" -> Json.obj(
                    "type" -> "string",
                    "format" -> "password",
                    "label" -> "account.creation.form.password.label",
                    "constraints" -> Json.arr(
                      Json.obj(
                        "type" -> "required",
                        "message" -> "constraints.required.password"
                      ),
                      Json.obj(
                        "type" -> "matches",
                        "regexp" -> "^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[#$^+=!*()@%&]).{8,1000}$",
                        "message" -> "constraints.matches.password"
                      )
                    )
                  ),
                  "confirmPassword" -> Json.obj(
                    "type" -> "string",
                    "format" -> "password",
                    "label" -> "account.creation.form.confirm.password.label",
                    "constraints" -> Json.arr(
                      Json.obj(
                        "type" -> "required",
                        "message" -> "constraints.required.confirmPassword"
                      ),
                      Json.obj(
                        "type" -> "oneOf",
                        "arrayOfValues" -> Json
                          .arr(Json.obj("ref" -> "password")),
                        "message" -> "constraints.oneof.confirm.password"
                      )
                    )
                  )
                )
                .some,
              formatter = "".some
            )
            val mailStep = ValidationStep.Email(
              id = IdGenerator.token(32),
              emails = Seq("${form.email}"),
              message = "".some,
              title = "confirm email"
            )

            val jsTenant = tenant.as[JsObject] +
              ("accountCreationProcess" -> json.SeqValidationStepFormat.writes(
                Seq(
                  formStep,
                  mailStep
                )
              ))
            json.TenantFormat.reads(jsTenant) match {
              case JsSuccess(value, _) => dataStore.tenantRepo.save(value)

              case JsError(e) =>
                logger.error(
                  s"unable to evolve tenant ${(tenant \ "_id").as[String]}"
                )
                logger.error(e.toString())
                FastFuture.successful(())
            }
          case _ =>
            logger.error(
              s"unable to evolve tenant - no admin team found"
            )
            FastFuture.successful(())
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_1840_c extends EvolutionScript {
  override def version: String = "18.4.0_c"
  override def description: String = s"now subsumed by evolution_1900"

  // Originally populated subscription.bearerToken from Otoroshi. The bearer
  // is now stored on the Keyring entity (see evolution_1900), so this is a
  // no-op on the new data model. Kept for ordering in the evolution chain.
  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        _: DataStore,
        _: Materializer,
        _: ExecutionContext,
        _: OtoroshiClient
    ) => {
      Future.successful(Done)
    }
}

object evolution_1860 extends EvolutionScript {
  override def version: String = "1.6.0"
  override def description: String = s"Convert footer to CMS format"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      dataStore.tenantRepo
        .streamAllRaw()
        .mapAsync(10) { value =>
          (value \ "style" \ "footer").asOpt[String] match {
            case Some(footer) =>
              val tenant = (value \ "_id").as(using json.TenantIdFormat)
              dataStore.cmsRepo
                .findByName(tenant, "footer.html")
                .map {
                  case Some(_) => FastFuture.successful(())
                  case None =>
                    dataStore.cmsRepo
                      .forTenant(tenant)
                      .save(
                        CmsPage(
                          id = CmsPageId("-footer"),
                          tenant = tenant,
                          visible = true,
                          authenticated = false,
                          name = "footer.html",
                          forwardRef = None,
                          tags = List(),
                          metadata = Map(),
                          contentType = "text/html",
                          body = s"$footer",
                          path = Some("/footer"),
                          lastPublishedDate = Some(DateTime.now())
                        )
                      )
                }
            case None => FastFuture.successful(())
          }
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_1892 extends EvolutionScript {
  override def version: String = "18.9.2"
  override def description: String = s"re-run 18.9.0 clean orphaned entities (fixed)"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] = {

    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) =>
      {

        given ExecutionContext = ec

        val cleanTeamUsers = dataStore.teamRepo
          .forAllTenant()
          .execute(
            query = s"""
               |UPDATE teams t
               |SET content = jsonb_set(
               |        t.content,
               |        '{users}',
               |        COALESCE(
               |                (
               |                    SELECT jsonb_agg(u_ref)
               |                    FROM jsonb_array_elements(t.content->'users') AS u_ref
               |                    WHERE EXISTS (
               |                        SELECT 1
               |                        FROM users u
               |                        WHERE u.content->>'_id' = u_ref->>'userId'
               |                          AND u._deleted = false
               |                    )
               |                ),
               |                '[]'::jsonb
               |        )
               |              )
               |WHERE t._deleted = false
               |  AND EXISTS (
               |    SELECT 1
               |    FROM jsonb_array_elements(t.content->'users') AS u_ref
               |    WHERE NOT EXISTS (
               |        SELECT 1
               |        FROM users u
               |        WHERE u.content->>'_id' = u_ref->>'userId'
               |          AND u._deleted = false
               |    )
               |);
               |""".stripMargin
          )

        val cleanUnusedPlans = dataStore.usagePlanRepo
          .forAllTenant()
          .execute(
            query = """
              |UPDATE usage_plans p
              |SET _deleted = true, content = jsonb_set(content, '{_deleted}', 'true')
              |WHERE p._deleted = false
              |  AND NOT EXISTS (
              |    SELECT 1
              |    FROM apis a,
              |         LATERAL jsonb_array_elements_text(a.content->'possibleUsagePlans') AS plan_ref
              |    WHERE plan_ref = p.content->>'_id'
              |      AND a._deleted = false
              |);
              |""".stripMargin
          )

        val cleanApiNotifications = dataStore.notificationRepo
          .forAllTenant()
          .execute(
            query = """
              |DELETE FROM notifications n
              |WHERE n.content->'action'->>'api' IS NOT NULL
              |  AND n.content->'action'->>'type' <> 'OtoroshiSyncApiError'
              |  AND NOT EXISTS (
              |    SELECT 1
              |    FROM apis a
              |    WHERE (a.content->>'_id' = n.content->'action'->>'api')
              |      AND a._deleted = false
              |);
              |""".stripMargin
          )

        val cleanPlanNotifications = dataStore.notificationRepo
          .forAllTenant()
          .execute(
            query = """
              |DELETE FROM notifications n
              |WHERE n.content->'action'->>'plan' IS NOT NULL
              |  AND n.content->'action'->>'type' <> 'OtoroshiSyncApiError'
              |  AND NOT EXISTS (
              |    SELECT 1
              |    FROM usage_plans p
              |    WHERE (p.content->>'_id' = n.content->'action'->>'plan')
              |      AND p._deleted = false
              |);
              |""".stripMargin
          )

        val cleanOrphanedSubscription = dataStore.apiSubscriptionRepo
          .forAllTenant()
          .execute(
            query = """
              |UPDATE api_subscriptions s
              |SET _deleted = true, content = jsonb_set(content, '{_deleted}', 'true')
              |WHERE s._deleted = false
              |  AND (
              |    NOT EXISTS (
              |        SELECT 1 FROM apis a
              |        WHERE a.content->>'_id' = s.content->>'api'
              |          AND a._deleted = false
              |    )
              |    OR NOT EXISTS (
              |        SELECT 1 FROM usage_plans p
              |        WHERE p.content->>'_id' = s.content->>'plan'
              |          AND p._deleted = false
              |    )
              |  );
              |""".stripMargin
          )

        val cleanSubscriptionDemandNotification = dataStore.notificationRepo
          .forAllTenant()
          .execute(
            query = """
              |DELETE FROM notifications n
              |WHERE n.content->'action'->>'demand' IS NOT NULL
              |  AND NOT EXISTS (
              |    SELECT 1
              |    FROM subscription_demands sd
              |    WHERE sd.content->>'_id' = n.content->'action'->>'demand'
              |);
              |""".stripMargin
          )

        val cleanStepValidators = dataStore.stepValidatorRepo
          .forAllTenant()
          .execute(
            query = """
              |DELETE FROM step_validators sv
              |WHERE NOT EXISTS (
              |    SELECT 1
              |    FROM subscription_demands sd
              |    WHERE sd.content->>'_id' = sv.content->>'subscriptionDemand'
              |);
              |""".stripMargin
          )

        val cleanLegacyNotifs = dataStore.notificationRepo
          .forAllTenant()
          .execute(
            query = """
              |DELETE FROM notifications n
              |WHERE n.content->'action'->>'type' IN (
              |    'NewPostPublished',
              |    'NewIssueOpen',
              |    'NewCommentOnIssue',
              |    'ApiKeyDeletionInformation',
              |    'ApiKeyRotationInProgress',
              |    'ApiKeyRotationEnded',
              |    'ApiKeyRefresh'
              |);
              |""".stripMargin
          )

        for {
          _ <- cleanTeamUsers
          _ <- cleanUnusedPlans
          _ <- cleanApiNotifications
          _ <- cleanPlanNotifications
          _ <- cleanOrphanedSubscription
          _ <- cleanSubscriptionDemandNotification
          _ <- cleanStepValidators
          _ <- cleanLegacyNotifs
        } yield Done
      }
  }
}

object evolution_1900 extends EvolutionScript {
  override def version: String = "19.0.0"
  override def description: String = s"migrate parent/child subscriptions to keyrings"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] = {

    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) =>
      {
        given ExecutionContext = ec

        for {
          _ <- migrateSubscriptions(query =>
            dataStore.queryRaw(query, "content").map(_ => ())
          )
          // Unrelated to keyrings: reduce OtoroshiSyncApiError.api to its id.
          _ <- dataStore.notificationRepo
            .forAllTenant()
            .execute(
              query = """UPDATE notifications n
                |SET content = jsonb_set(n.content, '{action,api}', n.content->'action'->'api'->'_id', false)
                |WHERE n.content->'action'->>'type' = 'OtoroshiSyncApiError'""".stripMargin
            )
        } yield Done
      }
  }

  private[env] def migrateSubscriptions(
      execute: String => Future[Unit]
  )(implicit ec: ExecutionContext): Future[Done] = {
    // The whole migration is idempotent (each step is guarded so it only
    // touches not-yet-migrated rows) and ordered (steps are chained, not
    // run as eager vals). A keyring reuses its root subscription's id, which
    // keeps the linking self-contained.
    for {
      // 1. create one keyring per root, including internal admin/CMS keys.
      _ <- execute(
        """
                |INSERT INTO keyrings (_id, _deleted, content)
                |SELECT s._id,
                |       false,
                |       jsonb_build_object(
                |         '_id', s._id,
                |         '_tenant', s.content->>'_tenant',
                |         'team', s.content->>'team',
                |         '_deleted', false,
                |         'apiKey', s.content->'apiKey',
                |         'otoroshiSettings', CASE
                |           WHEN p.content->'otoroshiTarget'->>'otoroshiSettings' IS NOT NULL
                |             THEN jsonb_build_object('type', 'Otoroshi', 'id', p.content->'otoroshiTarget'->>'otoroshiSettings')
                |             ELSE jsonb_build_object('type', 'Internal')
                |           END,
                |         'createdAt', s.content->'createdAt',
                |         'rotation', s.content->'rotation',
                |         'integrationToken', s.content->>'integrationToken',
                |         'bearerToken', s.content->'bearerToken',
                |         'thirdPartySubscriptionInformations', s.content->'thirdPartySubscriptionInformations',
                |         'customName', coalesce((a.content->>'name') || ' - ' || (p.content->>'customName'), s.content->'apiKey'->>'clientName')
                |       )
                |FROM api_subscriptions s
                |LEFT JOIN apis a ON a.content->>'_id' = s.content->>'api'
                |JOIN usage_plans p ON p.content->>'_id' = s.content->>'plan'
                |WHERE s._deleted = false
                |  AND s.content->>'parent' IS NULL
                |  AND s.content->>'keyring' IS NULL
                |ON CONFLICT (_id) DO NOTHING;
                |""".stripMargin
      )
      // 2. attach root subscriptions to their keyring (= own id), drop 'parent'
      _ <- execute(
        """
                |UPDATE api_subscriptions s
                |SET content = jsonb_set(s.content - 'parent', '{keyring}', to_jsonb(s._id))
                |WHERE s._deleted = false
                |  AND s.content->>'parent' IS NULL
                |  AND s.content->>'keyring' IS NULL
                |  AND EXISTS (SELECT 1 FROM keyrings k WHERE k._id = s._id);
                |""".stripMargin
      )
      // 3. attach child subscriptions to their parent's keyring, drop 'parent'
      _ <- execute(
        """
                |UPDATE api_subscriptions s
                |SET content = jsonb_set(s.content - 'parent', '{keyring}', to_jsonb(s.content->>'parent'))
                |WHERE s._deleted = false
                |  AND s.content->>'parent' IS NOT NULL
                |  AND s.content->>'keyring' IS NULL
                |  AND EXISTS (SELECT 1 FROM keyrings k WHERE k._id = s.content->>'parent');
                |""".stripMargin
      )
      // 4. pending demands: 'parentSubscription' (a sub id) -> the keyring of
      // that subscription
      _ <- execute(
        """
                |UPDATE subscription_demands d
                |SET content = jsonb_set(d.content - 'parentSubscription', '{keyring}', to_jsonb(s.content->>'keyring'))
                |FROM api_subscriptions s
                |WHERE d.content->>'parentSubscription' = s._id
                |  AND s.content->>'keyring' IS NOT NULL;
                |""".stripMargin
      )
      // 5. same for pending ApiSubscriptionDemand notifications
      _ <- execute(
        """
                |UPDATE notifications n
                |SET content = jsonb_set(n.content #- '{action,parentSubscriptionId}', '{action,keyring}', to_jsonb(s.content->>'keyring'))
                |FROM api_subscriptions s
                |WHERE n.content->'action'->>'parentSubscriptionId' = s._id
                |  AND s.content->>'keyring' IS NOT NULL;
                |""".stripMargin
      )
    } yield Done
  }
}

object evolution_1901 extends EvolutionScript {
  override def version: String = "19.0.1"
  override def description: String = s"migrate remaining internal subscriptions to keyrings"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      evolution_1900.migrateSubscriptions(query =>
        dataStore.queryRaw(query, "content").map(_ => ())
      )
    }
}

object evolution_18110 extends EvolutionScript {
  override def version: String = "18.11.0"
  override def description: String = s"physically purge all logically deleted rows (_deleted = true)"

  // All tables created with `allFields = true` carry a `_deleted` column.
  // (messages, audit_events, user_sessions, evolutions don't have it.)
  private val tablesWithDeletedFlag: Seq[String] = Seq(
    "tenants",
    "password_reset",
    "account_creation",
    "teams",
    "apis",
    "translations",
    "api_subscriptions",
    "api_documentation_pages",
    "notifications",
    "consumptions",
    "users",
    "api_posts",
    "api_issues",
    "cmspages",
    "operations",
    "email_verifications",
    "subscription_demands",
    "step_validators",
    "usage_plans",
    "assets",
    "reports_info",
    "api_subscription_transfers",
    "job_informations"
  )

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec
      tablesWithDeletedFlag
        .foldLeft(Future.successful(())) { (acc, table) =>
          acc.flatMap { _ =>
            dataStore.notificationRepo
              .forAllTenant()
              .execute(query = s"DELETE FROM $table WHERE _deleted = true;")
              .map(purged =>
                logger.info(
                  s"purged $purged rows from $table"
                )
              )
          }
        }
        .map(_ => Done)
    }
}

object evolution_18110_b extends EvolutionScript {
  override def version: String = "18.11.0_b"
  override def description: String = s"deduplicate personal teams and enforce one personal team per (tenant, user)"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      // Concurrent first-login requests used to race in LoginFilter.findUserTeam and
      // create several personal teams for the same user. Such races always produce
      // EMPTY teams, so we drop the empty duplicates (keeping the data-bearing one when
      // there is one, otherwise the oldest _id) before enforcing uniqueness.
      val dedupEmptyDuplicatePersonalTeams =
        """WITH personal AS (
          |  SELECT t._id,
          |         t.content->>'_tenant'            AS tenant,
          |         t.content->'users'->0->>'userId' AS owner,
          |         (EXISTS (SELECT 1 FROM api_subscriptions s
          |                    WHERE s.content->>'team' = t._id AND s._deleted = false)
          |          OR EXISTS (SELECT 1 FROM apis a
          |                       WHERE a.content->>'team' = t._id AND a._deleted = false)) AS has_data
          |  FROM teams t
          |  WHERE t._deleted = false AND t.content->>'type' = 'Personal'
          |),
          |ranked AS (
          |  SELECT _id, has_data,
          |         row_number() OVER (
          |           PARTITION BY tenant, owner ORDER BY has_data DESC, _id ASC
          |         ) AS rn
          |  FROM personal
          |)
          |DELETE FROM teams
          | WHERE _id IN (SELECT _id FROM ranked WHERE rn > 1 AND has_data = false);
          |""".stripMargin

      // Partial unique index: at most one non-deleted personal team per (tenant, owner).
      // A personal team always has exactly one member, hence users->0 is the owner.
      val createUniqueIndex =
        """CREATE UNIQUE INDEX IF NOT EXISTS uniq_team_personal_user
          |ON teams ((content->>'_tenant'), (content->'users'->0->>'userId'))
          |WHERE _deleted = false AND content->>'type' = 'Personal';
          |""".stripMargin

      (for {
        deleted <- dataStore.teamRepo
          .forAllTenant()
          .execute(query = dedupEmptyDuplicatePersonalTeams)
        _ = logger.info(
          s"removed $deleted duplicate (empty) personal teams"
        )
        _ <- dataStore.teamRepo
          .forAllTenant()
          .execute(query = createUniqueIndex)
        _ = logger.info(
          s"ensured unique index uniq_team_personal_user"
        )
      } yield Done)
    }
}

object evolution_1910 extends EvolutionScript {
  override def version: String = "19.1.0"
  override def description: String = s"drop the JSONB indexes no query reads any more"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      // Every entity carries its id twice: the `_id` column, which holds the
      // PRIMARY KEY, and the JSON key `content->>'_id'`. Since the storage
      // layer went to typed SQL, every id lookup goes through the column, so
      // these expression indexes are only maintained — on every insert and
      // every save — and never read.
      //
      // `idx_user_tenant` goes with them: `UserRepo` is a plain `Repo`, not a
      // `TenantCapableRepo`, so no user query filters on `_tenant`.
      //
      // Reversible by hand — the evolution mechanism has no down-script, so
      // restoring means replaying these statements as CREATE INDEX:
      //   idx_api_id           ON apis              ((content->>'_id'))
      //   idx_notification_id  ON notifications     ((content->>'_id'))
      //   idx_team_id          ON teams             ((content->>'_id'))
      //   idx_plan_id          ON usage_plans       ((content->>'_id'))
      //   idx_session_id       ON user_sessions     ((content->>'_id'))
      //   idx_user_id          ON users             ((content->>'_id'))
      //   idx_subscription_id  ON api_subscriptions ((content->>'_id'))
      //   idx_keyring_id       ON keyrings          ((content->>'_id'))
      //   idx_user_tenant      ON users             ((content->>'_tenant'))
      val deadIndexes = Seq(
        "idx_api_id",
        "idx_notification_id",
        "idx_team_id",
        "idx_plan_id",
        "idx_session_id",
        "idx_user_id",
        "idx_subscription_id",
        "idx_keyring_id",
        "idx_user_tenant"
      )

      deadIndexes
        .foldLeft(Future.successful(())) { (acc, index) =>
          acc.flatMap { _ =>
            dataStore.userRepo
              .execute(query = s"DROP INDEX IF EXISTS $index;")
              .map { _ =>
                logger.info(s"dropped $index")
              }
          }
        }
        .map(_ => Done)
    }
}

object evolution_1910_b extends EvolutionScript {
  override def version: String = "19.1.0_b"
  override def description: String = s"purge legacy soft-deleted rows (_deleted = true)"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      // Logical deletion is gone: every deletion path now removes rows
      // physically. Rows that were flagged `_deleted = true` before this
      // change and never purged by the queue are dead weight — invisible to
      // the app (filtered by notDeletedSql), so removing them changes nothing
      // observable. This must run before notDeletedSql is dropped, otherwise
      // those tombstones would resurface.
      //
      // Only the tables created with the `_deleted` column (allFields = true in
      // PostgresDataStore.TABLES) are purged.
      val softDeleteTables = Seq(
        "tenants",
        "password_reset",
        "account_creation",
        "teams",
        "apis",
        "translations",
        "api_subscriptions",
        "api_documentation_pages",
        "notifications",
        "consumptions",
        "users",
        "api_posts",
        "api_issues",
        "cmspages",
        "operations",
        "email_verifications",
        "subscription_demands",
        "step_validators",
        "usage_plans",
        "assets",
        "reports_info",
        "api_subscription_transfers",
        "job_informations",
        "keyrings"
      )

      softDeleteTables
        .foldLeft(Future.successful(())) { (acc, table) =>
          acc.flatMap { _ =>
            dataStore.userRepo
              .execute(query = s"DELETE FROM $table WHERE _deleted = true;")
              .map { deleted =>
                logger.info(
                  s"purged $deleted legacy tombstones from $table"
                )
              }
          }
        }
        .map(_ => Done)
    }
}

object evolution_1910_c extends EvolutionScript {
  override def version: String = "19.1.0_c"
  override def description: String = s"rebuild uniq_team_personal_user without its _deleted predicate"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      // The entities stopped writing the `_deleted` key, so the column is left
      // NULL on every new row. `NULL = false` is not true, so the partial index
      // would silently stop covering new personal teams and the "one personal
      // team per user" uniqueness would be lost without any error.
      //
      // Rebuilding cannot conflict: evolution_1910_b purged the rows the old
      // predicate excluded, and every existing team row has the column set,
      // so the new predicate covers exactly the same rows as the old one.
      //
      // Reversible by hand — the evolution mechanism has no down-script:
      //   DROP INDEX uniq_team_personal_user;
      //   CREATE UNIQUE INDEX uniq_team_personal_user
      //   ON teams ((content->>'_tenant'), (content->'users'->0->>'userId'))
      //   WHERE _deleted = false AND content->>'type' = 'Personal';
      val statements = Seq(
        "DROP INDEX IF EXISTS uniq_team_personal_user;",
        """CREATE UNIQUE INDEX IF NOT EXISTS uniq_team_personal_user
          |ON teams ((content->>'_tenant'), (content->'users'->0->>'userId'))
          |WHERE content->>'type' = 'Personal';""".stripMargin
      )

      statements
        .foldLeft(Future.successful(())) { (acc, statement) =>
          acc.flatMap { _ =>
            dataStore.teamRepo
              .forAllTenant()
              .execute(query = statement)
              .map(_ => ())
          }
        }
        .map { _ =>
          logger.info(
            s"rebuilt uniq_team_personal_user"
          )
          Done
        }
    }
}

object evolution_1910_d extends EvolutionScript {
  override def version: String = "19.1.0_d"
  override def description: String = s"drop the _deleted column and its indexes"

  // The tables created with the `_deleted` column (allFields = true in the
  // former PostgresDataStore.TABLES).
  private[env] val tablesWithDeletedColumn = Seq(
    "tenants",
    "password_reset",
    "account_creation",
    "teams",
    "apis",
    "translations",
    "api_subscriptions",
    "api_documentation_pages",
    "notifications",
    "consumptions",
    "users",
    "api_posts",
    "api_issues",
    "cmspages",
    "operations",
    "email_verifications",
    "subscription_demands",
    "step_validators",
    "usage_plans",
    "assets",
    "reports_info",
    "api_subscription_transfers",
    "job_informations",
    "keyrings"
  )

  // Expression indexes on the JSON key, not on the column: dropping the column
  // does not take them with it, so they have to go explicitly.
  private val deletedIndexes = Seq(
    "idx_api_deleted",
    "idx_notification_deleted",
    "idx_team_deleted",
    "idx_plan_deleted",
    "idx_user_deleted",
    "idx_keyring_deleted"
  )

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      // Nothing reads or writes the flag any more: the read filter went with
      // the typed queries, the write family was dead code, and the entities
      // stopped serialising the key.
      //
      // Reversible by hand — the evolution mechanism has no down-script:
      //   ALTER TABLE <table> ADD COLUMN _deleted BOOLEAN;   -- 24 tables
      //   UPDATE <table> SET _deleted = false;
      //   CREATE INDEX idx_api_deleted          ON apis          ((content->>'_deleted'));
      //   CREATE INDEX idx_notification_deleted ON notifications ((content->>'_deleted'));
      //   CREATE INDEX idx_team_deleted         ON teams         ((content->>'_deleted'));
      //   CREATE INDEX idx_plan_deleted         ON usage_plans   ((content->>'_deleted'));
      //   CREATE INDEX idx_user_deleted         ON users         ((content->>'_deleted'));
      //   CREATE INDEX idx_keyring_deleted      ON keyrings      ((content->>'_deleted'));
      val statements =
        deletedIndexes.map(index => s"DROP INDEX IF EXISTS $index;") ++
          tablesWithDeletedColumn.map(table =>
            s"ALTER TABLE $table DROP COLUMN IF EXISTS _deleted;"
          )

      statements
        .foldLeft(Future.successful(())) { (acc, statement) =>
          acc.flatMap { _ =>
            dataStore.userRepo
              .execute(query = statement)
              .map(_ => logger.info(s"$statement"))
          }
        }
        .map(_ => Done)
    }
}

object evolution_1920 extends EvolutionScript {
  override def version: String = "19.2.0"
  override def description: String = s"provision managed empty groups in existing Otoroshi instances"

  private[daikoku] def provisionTenant(
      tenant: Tenant,
      dataStore: DataStore,
      otoroshiClient: OtoroshiClient
  )(implicit ec: ExecutionContext): Future[Done] = {
    val configured = tenant.copy(otoroshiSettings =
      tenant.otoroshiSettings.map(settings =>
        if (settings.keyringEmptyGroup.isDefined) settings
        else
          settings.copy(keyringEmptyGroup =
            Some(
              KeyringEmptyGroup(
                IdGenerator.token(32),
                IdGenerator.token(64)
              )
            )
          )
      )
    )
    val persisted =
      if (configured == tenant) Future.successful(())
      else
        dataStore.tenantRepo.save(configured).flatMap {
          case true => Future.successful(())
          case false =>
            Future.failed(
              new IllegalStateException(
                s"Evolution $version: could not save empty group identities for tenant ${tenant.id.value}"
              )
            )
        }

    persisted.flatMap { _ =>
      configured.otoroshiSettings.toSeq
        .sortBy(_.id.value)
        .foldLeft(Future.successful(Done)) { (previous, settings) =>
          previous.flatMap { _ =>
            otoroshiClient
              .ensureKeyringEmptyGroup()(using settings)
              .flatMap {
                case Right(_) =>
                  logger.info(
                    s"verified empty group for tenant ${tenant.id.value}, Otoroshi ${settings.id.value}"
                  )
                  Future.successful(Done)
                case Left(error) =>
                  Future.failed(
                    new IllegalStateException(
                      s"Evolution $version: tenant ${tenant.id.value}, Otoroshi ${settings.id.value}: ${error.getErrorMessage()}"
                    )
                  )
              }
          }
        }
    }
  }

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        otoroshiClient: OtoroshiClient
    ) => {
      given ExecutionContext = ec
      dataStore.tenantRepo
        .streamAllRaw()
        .mapAsync(1) { value =>
          TenantFormat.reads(value) match {
            case JsSuccess(tenant, _) =>
              provisionTenant(tenant, dataStore, otoroshiClient)
            case JsError(errors) =>
              Future.failed(
                new IllegalStateException(
                  s"Evolution $version: invalid tenant: ${JsError.toJson(errors)}"
                )
              )
          }
        }
        .runWith(Sink.ignore)(using mat)
    }
}

object evolution_1920_b extends EvolutionScript {
  override def version: String = "19.2.0_b"
  override def description: String = s"add an empty teamCreationProcess to the tenants that have none"

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        _: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      val statements = Seq(
        """UPDATE tenants
          |SET content = jsonb_set(content, '{teamCreationProcess}', '[]'::jsonb, true)
          |WHERE content IS NOT NULL
          |  AND (
          |    NOT (content ? 'teamCreationProcess')
          |    OR content->'teamCreationProcess' = 'null'::jsonb
          |  );""".stripMargin
      )

      statements
        .foldLeft(Future.successful(())) { (acc, statement) =>
          acc.flatMap { _ =>
            dataStore.teamRepo
              .forAllTenant()
              .execute(query = statement)
              .map(_ => ())
          }
        }
        .map { _ =>
          logger.info(
            s"teamCreationProcess added to the tenants"
          )
          Done
        }
    }
}

object evolution_1920_c extends EvolutionScript {
  override def version: String = "19.2.0_c"
  override def description: String = s"delete Message management"

  override def script: (
    Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
    ) => Future[Done] =
    (
      _: Option[DatastoreId],
      dataStore: DataStore,
      _: Materializer,
      ec: ExecutionContext,
      _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      dataStore.userRepo
        .execute(query =
          """DO $$
            |BEGIN
            |  IF to_regclass('messages') IS NOT NULL THEN
            |    DROP TABLE messages;
            |  END IF;
            |END
            |$$;""".stripMargin)
        .map { _ =>
          logger.info(s"dropped messages table")
          Done
        }
    }
}

object evolution_1920_d extends EvolutionScript {
  override def version: String = "19.2.0_d"
  override def description: String = s"serve the home, 404 and login required pages chosen on the tenants from their conventional paths"

  private case class LegacyPageSetting(
      key: String,
      path: String,
      needsHomePageVisible: Boolean
  )

  private val legacyPageSettings = Seq(
    LegacyPageSetting(
      key = "homeCmsPage",
      path = "/",
      needsHomePageVisible = true
    ),
    LegacyPageSetting(
      key = "notFoundCmsPage",
      path = "/404",
      needsHomePageVisible = true
    ),
    LegacyPageSetting(
      key = "authenticatedCmsPage",
      path = "/login-required",
      needsHomePageVisible = false
    )
  )

  private def forwardPage(
      chosen: CmsPage,
      path: String,
      occupant: Option[CmsPage]
  ): CmsPage = {
    val pageAtPath = occupant.getOrElse(
      CmsPage(
        id = CmsPageId(IdGenerator.token(32)),
        tenant = chosen.tenant,
        visible = chosen.visible,
        authenticated = chosen.authenticated,
        name = chosen.name,
        forwardRef = None,
        tags = List(),
        metadata = Map(),
        contentType = chosen.contentType,
        body = "",
        path = Some(path),
        exact = true
      )
    )

    pageAtPath.copy(
      forwardRef = Some(chosen.id),
      visible = chosen.visible,
      authenticated = chosen.authenticated
    )
  }

  private def chosenPage(
      tenant: JsValue,
      setting: LegacyPageSetting,
      pages: Seq[CmsPage]
  ): Option[CmsPage] = {
    val homePageVisible =
      (tenant \ "style" \ "homePageVisible").asOpt[Boolean].getOrElse(false)

    val active = homePageVisible || !setting.needsHomePageVisible

    val chosenPageId = (tenant \ "style" \ setting.key)
      .asOpt[String]
      .filter(_ => active)

    chosenPageId.flatMap(id => pages.find(_.id.value == id))
  }

  private def pagesToSave(
      setting: LegacyPageSetting,
      chosen: CmsPage,
      pages: Seq[CmsPage]
  ): Seq[CmsPage] = {
    val others = pages.filter(page =>
      page.path.contains(setting.path) && page.id != chosen.id
    )

    if (chosen.path.contains(setting.path)) {
      others.map(_.copy(path = None))
    } else {
      val forward = forwardPage(chosen, setting.path, others.headOption)
      val displaced = others.drop(1).map(_.copy(path = None))

      forward +: displaced
    }
  }

  private[daikoku] def migrateTenant(
      tenant: JsValue,
      dataStore: DataStore
  )(implicit ec: ExecutionContext): Future[Unit] = {
    val tenantId = (tenant \ "_id").as(using TenantIdFormat)
    val repo = dataStore.cmsRepo.forTenant(tenantId)

    repo.findAll().flatMap { pages =>
      val updates = legacyPageSettings.flatMap { setting =>
        chosenPage(tenant, setting, pages)
          .map(chosen => pagesToSave(setting, chosen, pages))
          .getOrElse(Seq.empty)
      }

      updates.foldLeft(Future.successful(())) { (previous, page) =>
        previous.flatMap { _ =>
          logger.info(
            s"tenant ${tenantId.value}: page ${page.id.value} saved with path ${page.path.getOrElse("none")}"
          )

          repo.save(page).map(_ => ())
        }
      }
    }
  }

  override def script: (
      Option[DatastoreId],
      DataStore,
      Materializer,
      ExecutionContext,
      OtoroshiClient
  ) => Future[Done] =
    (
        _: Option[DatastoreId],
        dataStore: DataStore,
        mat: Materializer,
        ec: ExecutionContext,
        _: OtoroshiClient
    ) => {
      given ExecutionContext = ec

      dataStore.tenantRepo
        .streamAllRaw()
        .mapAsync(1)(tenant => migrateTenant(tenant, dataStore))
        .runWith(Sink.ignore)(using mat)
    }
}

object evolutions {
  val list: List[EvolutionScript] =
    List(
      evolution_102,
      evolution_150,
      evolution_151,
      evolution_155,
      evolution_157,
      evolution_157_b,
      evolution_157_c,
      evolution_1612_a,
      evolution_1612_b,
      evolution_1612_c,
      evolution_1613,
      evolution_1613_b,
      evolution_1630,
      evolution_1634,
      evolution_1750,
      evolution_1820,
      evolution_1830,
      evolution_1840_a,
      evolution_1840_b,
      evolution_1840_c,
      evolution_1860,
      evolution_1892,
      evolution_18110,
      evolution_18110_b,
      evolution_1900,
      evolution_1901,
      evolution_1910,
      evolution_1910_b,
      evolution_1910_c,
      evolution_1910_d,
      // reads legacy tenant keys that any later tenant save drops: keep it before evolution_1920
      evolution_1920_d,
      evolution_1920,
      evolution_1920_b,
      evolution_1920_c
    )
  def run(
      dataStore: DataStore,
      otoroshiClient: OtoroshiClient
  )(implicit ec: ExecutionContext, mat: Materializer): Future[Done] = {
    AppLogger.info("Running missing evolutions")
    Source
      .future(prepareLegacySchema(dataStore))
      .flatMapConcat(_ => Source(list))
      .mapAsync(1) { evolution =>
        dataStore.evolutionRepo
          .findByVersion(evolution.version)
          .flatMap {
            case None =>
              evolution.run(None, dataStore, otoroshiClient).flatMap { _ =>
                dataStore.evolutionRepo
                  .save(
                    Evolution(
                      id = DatastoreId(IdGenerator.token(32)),
                      version = evolution.version,
                      applied = true
                    )
                  )
                  .map(f => {
                    evolution.logger.info(s"[${evolution.version}] done")
                    f
                  })
              }

            case Some(e) if !e.applied =>
              evolution
                .run(Some(e.id), dataStore, otoroshiClient)
                .flatMap { _ =>
                  dataStore.evolutionRepo
                    .save(
                      Evolution(
                        id = e.id,
                        version = evolution.version,
                        applied = true
                      )
                    )
                    .map(f => {
                      evolution.logger.info(s"[${evolution.version}] done")
                      f
                    })
                }

            case _ => FastFuture.successful(Done)
          }
      }
      .runWith(Sink.ignore)
  }

  private def prepareLegacySchema(
      dataStore: DataStore
  )(implicit ec: ExecutionContext): Future[Unit] =
    dataStore.evolutionRepo
      .findByVersion(evolution_1910_d.version)
      .flatMap {
        case Some(evolution) if evolution.applied =>
          Future.successful(())
        case _ =>
          AppLogger.info(
            "Preparing legacy soft-delete columns for pending evolutions"
          )
          dataStore.withTransaction {
            evolution_1910_d.tablesWithDeletedColumn
              .foldLeft(Future.successful(())) { (previous, table) =>
                previous.flatMap { _ =>
                  for {
                    _ <- dataStore.userRepo.execute(
                      s"ALTER TABLE $table ADD COLUMN IF NOT EXISTS _deleted boolean"
                    )
                    _ <- dataStore.userRepo.execute(
                      s"""UPDATE $table
                         |SET _deleted = COALESCE((content->>'_deleted')::boolean, false)
                         |WHERE _deleted IS NULL""".stripMargin
                    )
                    _ <- dataStore.userRepo.execute(
                      s"ALTER TABLE $table ALTER COLUMN _deleted SET DEFAULT false"
                    )
                  } yield ()
                }
              }
          }
      }
}
