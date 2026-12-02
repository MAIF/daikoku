package fr.maif.daikoku.controllers

import com.github.tomakehurst.wiremock.WireMockServer
import com.github.tomakehurst.wiremock.client.WireMock
import com.github.tomakehurst.wiremock.client.WireMock._
import com.github.tomakehurst.wiremock.core.WireMockConfiguration._
import fr.maif.daikoku.domain._
import fr.maif.daikoku.testUtils.DaikokuSpecHelper
import org.joda.time.DateTime
import org.scalatest.BeforeAndAfterEach
import org.scalatest.concurrent.IntegrationPatience
import org.scalatestplus.play.PlaySpec
import play.api.libs.json.{JsArray, JsObject, Json}

import scala.util.Random

class ConsumptionControllerSpec()
    extends PlaySpec
    with DaikokuSpecHelper
    with IntegrationPatience
    with BeforeAndAfterEach {

  lazy val wireMockServer = new WireMockServer(wireMockConfig().port(stubPort))
  override def beforeEach(): Unit = {
    wireMockServer.start()
    WireMock.configureFor(stubHost, stubPort)
  }

  override def afterEach(): Unit = {
    wireMockServer.stop()
  }

  val payPerUsePlanId: UsagePlanId = UsagePlanId("5")
  val payperUserKeyring: Keyring = Keyring(
    id = KeyringId("test-keyring"),
    tenant = tenant.id,
    team = teamConsumerId,
    apiKey = OtoroshiApiKey("name", "id", "secret"),
    otoroshiSettings = KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
    createdAt = DateTime.now(),
    customName = "teamConsumer-apiName-planName-firstKeyring",
    integrationToken = "token"
  )
  val payperUserSub: ApiSubscription = ApiSubscription(
    id = ApiSubscriptionId("test"),
    tenant = tenant.id,
    plan = payPerUsePlanId,
    createdAt = DateTime.now(),
    team = teamConsumerId,
    api = defaultApi.api.id,
    by = userTeamAdminId,
    customName = None,
    keyring = payperUserKeyring.id
  )

  val yesterdayConsumption: ApiKeyConsumption = ApiKeyConsumption(
    id = DatastoreId("test"),
    tenant = tenant.id,
    team = teamConsumerId,
    api = defaultApi.api.id,
    plan = payPerUsePlanId,
    clientId = payperUserKeyring.apiKey.clientId,
    hits = 1000L,
    globalInformations = ApiKeyGlobalConsumptionInformations(
      1000L,
      100,
      200,
      None,
      None
    ),
    quotas = ApiKeyQuotas(
      authorizedCallsPerSec = 10000,
      authorizedCallsPerDay = 10000,
      authorizedCallsPerMonth = 10000,
      currentCallsPerSec = 1000,
      remainingCallsPerSec = 9000,
      currentCallsPerDay = 1000,
      remainingCallsPerDay = 9000,
      currentCallsPerMonth = 1000,
      remainingCallsPerMonth = 9000
    ),
    billing = ApiKeyBilling(1000, BigDecimal(30)),
    from = DateTime.now().minusDays(1).withTimeAtStartOfDay(),
    to = DateTime.now().withTimeAtStartOfDay(),
    state = ApiKeyConsumptionState.Completed
  )

  "a team admin" can {
    "get otoroshi group consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(userAdmin, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/apis/${defaultApi.api.id.value}/plan/${payPerUsePlanId.value}/consumption?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 200
      val eventualConsumptions =
        fr.maif.daikoku.domain.json.SeqConsumptionFormat
          .reads(resp.json.as[JsArray])
      eventualConsumptions.isSuccess mustBe true

      eventualConsumptions.get.length mustBe 1
      eventualConsumptions.get.head.hits mustBe 1000L
    }

    "get api consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(userAdmin, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/apis/${defaultApi.api.id.value}/consumption?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 200
      val eventualConsumptions =
        fr.maif.daikoku.domain.json.SeqConsumptionFormat
          .reads(resp.json.as[JsArray])
      eventualConsumptions.isSuccess mustBe true

      eventualConsumptions.get.length mustBe 1
      eventualConsumptions.get.head.hits mustBe 1000L
    }

    "get team consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(userAdmin, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/consumptions?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 200
      val eventualConsumptions =
        fr.maif.daikoku.domain.json.SeqConsumptionFormat
          .reads(resp.json)
      eventualConsumptions.isSuccess mustBe true

      eventualConsumptions.get.length mustBe 1
      eventualConsumptions.get.head.hits mustBe 1000L
    }

    "get team income" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(userAdmin, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamOwnerId.value}/income?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 200
      (resp.json \ 0 \ "billing" \ "total").as[BigDecimal] mustBe BigDecimal(30)
    }

    "get the daily consumption of the apis its team exposes" in {
      val todayConsumption = yesterdayConsumption.copy(
        id = DatastoreId("today"),
        hits = 400L,
        from = DateTime.now().withTimeAtStartOfDay(),
        to = DateTime.now()
      )
      val consumptionOfAnotherApi = yesterdayConsumption.copy(
        id = DatastoreId("another-api"),
        api = ApiId("api-of-another-team")
      )

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption,
          todayConsumption,
          consumptionOfAnotherApi
        )
      )
      val session = loginWithBlocking(userAdmin, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/exposed-consumptions?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 200

      val exposedConsumptions = resp.json.as[JsArray].value
      exposedConsumptions.map(c => (c \ "hits").as[Long]) mustBe Seq(
        1000L,
        400L
      )
      (exposedConsumptions.head \ "apiName")
        .as[String] mustBe defaultApi.api.name
      (exposedConsumptions.head \ "teamName")
        .as[String] mustBe teamConsumer.name
    }

    "get team billings" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(userAdmin, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamConsumerId.value}/billings?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 200

      (resp.json \ 0 \ "billing" \ "total").as[BigDecimal] mustBe BigDecimal(30)

    }

    "see the last day of a closed month in the team consumption and income" in {
      val lastDay =
        DateTime.now().withDayOfMonth(1).withTimeAtStartOfDay().minusDays(1)

      val lastDayConsumption = yesterdayConsumption.copy(
        id = DatastoreId("last-day"),
        from = lastDay,
        to = lastDay.plusDays(1)
      )
      val nextMonthConsumption = yesterdayConsumption.copy(
        id = DatastoreId("next-month"),
        from = lastDay.plusDays(1),
        to = lastDay.plusDays(2)
      )

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(lastDayConsumption, nextMonthConsumption)
      )
      val session = loginWithBlocking(userAdmin, tenant)

      val from = lastDay.withDayOfMonth(1).getMillis
      val to = lastDay.plusDays(1).getMillis - 1

      def idsOf(path: String): Seq[String] = {
        val resp = httpJsonCallBlocking(path = path)(using tenant, session)
        resp.status mustBe 200

        val consumptions = resp.json.as[JsArray].value.toSeq

        consumptions.map(consumption => (consumption \ "_id").as[String])
      }

      idsOf(
        s"/api/teams/${teamConsumerId.value}/consumptions?from=$from&to=$to"
      ) mustBe Seq("last-day")
      idsOf(
        s"/api/teams/${teamOwnerId.value}/income?from=$from&to=$to"
      ) mustBe Seq("last-day")
    }

    "not sync the consumption of an ended subscription" in {
      val endedSub = payperUserSub.copy(
        blockedBy = Set(SubscriptionBlockReason.Ended)
      )

      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(endedSub),
        keyrings = Seq(payperUserKeyring)
      )
      val session = loginWithBlocking(userAdmin, tenant)

      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${endedSub.id.value}/consumption/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 200
      resp.json.as[JsArray].value mustBe empty
    }

    "sync apikey consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan = defaultApi.plans.find(p => p.id == payPerUsePlanId).get
      val otoroshiTarget = plan.otoroshiTarget

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      val otoApiKey = ActualOtoroshiApiKey(
        clientId = payperUserKeyring.apiKey.clientId,
        clientSecret = payperUserKeyring.apiKey.clientSecret,
        clientName = payperUserKeyring.apiKey.clientName,
        authorizedEntities = otoroshiTarget.get.authorizedEntities.value,
        throttlingQuota = callPerSec,
        dailyQuota = callPerDay,
        monthlyQuota = callPerMonth,
        constrainedServicesOnly = true,
        tags = Set.empty[String],
        restrictions = ApiKeyRestrictions(),
        metadata = Map(),
        rotation = None,
        validUntil = payperUserSub.validUntil.map(_.getMillis)
      )

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val groupPath = s"/api/groups/[\\w-]*"
      stubFor(
        get(urlMatching(s"$groupPath.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  otoApiKey.asJson.as[JsObject] ++
                    Json.obj(
                      "id" -> otoroshiTarget.get.authorizedEntities.value.groups.head.value,
                      "name" -> otoroshiTarget.get.authorizedEntities.value.groups.head.value
                    )
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(userAdmin, tenant)
      val threeDayAgo =
        DateTime.now().minusDays(3).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().plusDays(1).withTimeAtStartOfDay().getMillis

      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${payperUserSub.id.value}/consumption/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 200

      val respConsumption = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${payperUserSub.id.value}/consumption?from=$threeDayAgo&to=$to"
      )(using tenant, session)
      respConsumption.status mustBe 200

      val maybeConsumption = json.SeqConsumptionFormat.reads(
        (respConsumption.json \ "consumptions").as[JsArray]
      )
      maybeConsumption.isSuccess mustBe true

      maybeConsumption.get.head.billing.hits mustBe 1000L
      maybeConsumption.get.head.billing.total mustBe 30L

    }

    "sync api consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan = defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(userAdmin, tenant)
      val threeDayAgo =
        DateTime.now().minusDays(3).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().plusDays(1).withTimeAtStartOfDay().getMillis

      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/apis/${defaultApi.api.id.value}/consumption/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 200

      val respConsumption = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${payperUserSub.id.value}/consumption?from=$threeDayAgo&to=$to"
      )(using tenant, session)
      respConsumption.status mustBe 200

      val maybeConsumption = json.SeqConsumptionFormat.reads(
        (respConsumption.json \ "consumptions").as[JsArray]
      )
      maybeConsumption.isSuccess mustBe true

      maybeConsumption.get.head.billing.hits mustBe 1000L
      maybeConsumption.get.head.billing.total mustBe 30L
    }

    "sync team billing/consumptions" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan = defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(userAdmin, tenant)
      val threeDayAgo =
        DateTime.now().minusDays(3).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().plusDays(1).withTimeAtStartOfDay().getMillis

      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamConsumerId.value}/billing/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 200

      val respConsumption = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${payperUserSub.id.value}/consumption?from=$threeDayAgo&to=$to"
      )(using tenant, session)
      respConsumption.status mustBe 200
      val maybeConsumption = json.SeqConsumptionFormat.reads(
        (respConsumption.json \ "consumptions").as[JsArray]
      )
      maybeConsumption.isSuccess mustBe true

      maybeConsumption.get.head.billing.hits mustBe 1000L
      maybeConsumption.get.head.billing.total mustBe 30L
    }

    "sync team income/group consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan =
        defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(userAdmin, tenant)
      val threeDayAgo =
        DateTime.now().minusDays(3).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().plusDays(1).withTimeAtStartOfDay().getMillis

      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamOwnerId.value}/income/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 200

      val respConsumption = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${payperUserSub.id.value}/consumption?from=$threeDayAgo&to=$to"
      )(using tenant, session)
      respConsumption.status mustBe 200

      val maybeConsumption = json.SeqConsumptionFormat.reads(
        (respConsumption.json \ "consumptions").as[JsArray]
      )
      maybeConsumption.isSuccess mustBe true

      maybeConsumption.get.head.billing.hits mustBe 1000L
      maybeConsumption.get.head.billing.total mustBe 30L
    }
  }

  "a user or apiEditor" can {
    val randomUser = Random.shuffle(Seq(user, userApiEditor)).head

    "not get otoroshi group consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(randomUser, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/apis/${defaultApi.api.id.value}/plan/${payPerUsePlanId.value}/consumption?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 403
    }

    "get api consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(randomUser, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/apis/${defaultApi.api.id.value}/consumption?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 403
    }

    "get team consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(randomUser, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/consumptions?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 403
    }

    "get team income" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(randomUser, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamOwnerId.value}/income?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 403
    }

    "not get the consumption of the apis a team exposes" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(randomUser, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().getMillis
      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/exposed-consumptions?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 403
    }

    "get team billings" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )
      val session = loginWithBlocking(randomUser, tenant)
      val from = DateTime.now().minusDays(1).withTimeAtStartOfDay().getMillis
      val to = DateTime.now().withTimeAtStartOfDay().getMillis
      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamConsumerId.value}/billings?from=$from&to=$to"
      )(using tenant, session)
      resp.status mustBe 403

    }

    "not sync apikey consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan =
        defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(randomUser, tenant)

      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamConsumerId.value}/subscription/${payperUserSub.id.value}/consumption/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 403
    }

    "not sync api consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan =
        defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(randomUser, tenant)

      val resp = httpJsonCallBlocking(
        path =
          s"/api/teams/${teamOwnerId.value}/apis/${defaultApi.api.id.value}/consumption/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 403
    }

    "not sync team billing/consumptions" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan =
        defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(randomUser, tenant)

      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamConsumerId.value}/billing/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 403
    }

    "not sync team income/group consumption" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(daikokuAdmin, randomUser),
        teams = Seq(teamOwner, teamConsumer),
        usagePlans = defaultApi.plans,
        apis = Seq(defaultApi.api),
        subscriptions = Seq(payperUserSub),
        keyrings = Seq(payperUserKeyring),
        consumptions = Seq(
          yesterdayConsumption
        )
      )

      val plan =
        defaultApi.plans.find(p => p.id == payPerUsePlanId).get

      val callPerSec = 100L
      val callPerDay = 1000L
      val callPerMonth = 2000L

      wireMockServer.isRunning mustBe true
      stubFor(
        get(urlMatching(s"$otoroshiPathStats.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  Json.obj("hits" -> Json.obj("count" -> 2000))
                )
              )
              .withStatus(200)
          )
      )
      val otoPathQuotas =
        otoroshiPathApiKeyQuotas(payperUserKeyring.apiKey.clientId)
      stubFor(
        get(urlMatching(s"$otoPathQuotas.*"))
          .willReturn(
            aResponse()
              .withBody(
                Json.stringify(
                  ApiKeyQuotas(
                    authorizedCallsPerSec = plan.maxPerSecond.getOrElse(0),
                    currentCallsPerSec = callPerSec,
                    remainingCallsPerSec =
                      plan.maxPerSecond.getOrElse(0L) - callPerSec,
                    authorizedCallsPerDay = plan.maxPerDay.getOrElse(0),
                    currentCallsPerDay = callPerDay,
                    remainingCallsPerDay = plan.maxPerDay
                      .getOrElse(0L) - callPerDay,
                    authorizedCallsPerMonth = plan.maxPerMonth.getOrElse(0),
                    currentCallsPerMonth = callPerMonth,
                    remainingCallsPerMonth =
                      plan.maxPerMonth.getOrElse(0L) - callPerMonth
                  ).asJson
                )
              )
              .withStatus(200)
          )
      )

      val session = loginWithBlocking(randomUser, tenant)

      val resp = httpJsonCallBlocking(
        path = s"/api/teams/${teamOwnerId.value}/income/_sync",
        method = "POST"
      )(using tenant, session)

      resp.status mustBe 403
    }
  }

}
