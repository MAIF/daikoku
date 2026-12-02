package fr.maif.daikoku.jobs

import cats.implicits.catsSyntaxOptionId
import com.dimafeng.testcontainers.GenericContainer.FileSystemBind
import com.dimafeng.testcontainers.{ForAllTestContainer, GenericContainer}
import fr.maif.daikoku.domain.*
import fr.maif.daikoku.testUtils.DaikokuSpecHelper
import org.joda.time.DateTime
import org.scalatest.BeforeAndAfter
import org.scalatest.concurrent.IntegrationPatience
import org.scalatestplus.play.PlaySpec
import org.testcontainers.containers.BindMode
import play.api.libs.json.*

import scala.concurrent.Await
import scala.concurrent.duration.*

class OtoroshiSynchronizerJobSpec
    extends PlaySpec
    with DaikokuSpecHelper
    with IntegrationPatience
    with BeforeAndAfter
    with ForAllTestContainer {

  private val pwd = System.getProperty("user.dir")

  override val container: GenericContainer = GenericContainer(
    "maif/otoroshi",
    exposedPorts = Seq(8080),
    fileSystemBind = Seq(
      FileSystemBind(
        s"$pwd/test/fr/maif/daikoku/controllers/otoroshi.json",
        "/home/user/otoroshi.json",
        BindMode.READ_ONLY
      )
    ),
    env = Map("APP_IMPORT_FROM" -> "/home/user/otoroshi.json")
  )

  before {
    Await.result(cleanOtoroshiServer(container.mappedPort(8080)), 5.seconds)
  }

  private def containerizedTenant: Tenant =
    tenant.copy(
      otoroshiSettings = Set(
        OtoroshiSettings(
          id = containerizedOtoroshi,
          url = s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
          host = "otoroshi-api.oto.tools",
          clientSecret = otoroshiAdminApiKey.clientSecret,
          clientId = otoroshiAdminApiKey.clientId
        )
      )
    )

  private def triggerSyncJob(session: UserSession): Unit = {
    val response = httpJsonCallBlocking(
      path = "/api/jobs/otoroshi/_sync?key=secret",
      method = "POST",
      body = Json.obj().some
    )(using tenant, session)
    response.status mustBe 200
  }

  private def getApikey(clientId: String): JsValue =
    httpJsonCallWithoutSessionBlocking(
      path = s"/api/apikeys/$clientId",
      baseUrl = "http://otoroshi-api.oto.tools",
      headers = Map(
        "Otoroshi-Client-Id" -> otoroshiAdminApiKey.clientId,
        "Otoroshi-Client-Secret" -> otoroshiAdminApiKey.clientSecret,
        "Host" -> "otoroshi-api.oto.tools"
      ),
      port = container.mappedPort(8080)
    )(using tenant).json

  private def getApkMetadataFromOtoroshi(
      clientId: String
  ): Map[String, String] =
    (getApikey(clientId) \ "metadata").as[JsObject].as[Map[String, String]]

  private def testing(
      settings: OtoroshiSettingsId,
      entities: AuthorizedEntities,
      clientId: String
  ): Testing =
    Testing(
      enabled = true,
      auth = TestingAuth.ApiKey,
      username = Some(clientId),
      config = Some(
        TestingConfig(
          otoroshiSettings = settings,
          authorizedEntities = entities,
          clientName = s"testing-$clientId",
          tag = "testing",
          customMetadata = None,
          customMaxPerSecond = None,
          customMaxPerDay = None,
          customMaxPerMonth = None,
          customReadOnly = None
        )
      )
    )

  private def createOtoroshiKey(
      settings: OtoroshiSettings,
      key: ActualOtoroshiApiKey
  ): Unit =
    Await
      .result(
        daikokuComponents.otoroshiClient.createApiKey(key)(using settings),
        10.seconds
      )
      .fold(error => fail(error.getErrorMessage()), _ => ())

  private def getOtoroshiKey(
      settings: OtoroshiSettings,
      clientId: String
  ): ActualOtoroshiApiKey =
    Await
      .result(
        daikokuComponents.otoroshiClient.getApikey(clientId)(using settings),
        10.seconds
      )
      .fold(error => fail(error.getErrorMessage()), identity)

  "OtoroshiSynchronizerJob" should {
    "create a missing Otoroshi apikey from its active subscription" in {
      val plan = UsagePlan(
        id = UsagePlanId("sync.missing.plan"),
        tenant = tenant.id,
        customName = "sync-missing",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("source" -> "active-subscription")
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false)
      )
      val api = defaultApi.api.copy(
        id = ApiId("sync-missing-api"),
        name = "sync missing api",
        team = teamOwnerId,
        possibleUsagePlans = Seq(plan.id),
        defaultUsagePlan = Some(plan.id)
      )
      val keyring = Keyring(
        id = KeyringId("sync-missing-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = OtoroshiApiKey(
          clientName = "daikoku_test_missing_key",
          clientId = "missing-key-client-id",
          clientSecret = "missing-key-client-secret"
        ),
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "sync-missing-keyring",
        integrationToken = "sync-missing-token"
      )
      val subscription = ApiSubscription(
        id = ApiSubscriptionId("sync-missing-subscription"),
        tenant = tenant.id,
        keyring = keyring.id,
        plan = plan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = api.id,
        by = user.id,
        customName = Some("sync-missing-subscription")
      )

      setupEnvBlocking(
        tenants = Seq(containerizedTenant),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(api),
        usagePlans = Seq(plan),
        subscriptions = Seq(subscription),
        keyrings = Seq(keyring)
      )

      Await.result(
        cleanOtoroshiServer(container.mappedPort(8080), Seq.empty),
        5.seconds
      )
      triggerSyncJob(loginWithBlocking(userAdmin, tenant))

      val createdApikey = getApikey(keyring.apiKey.clientId)
      (createdApikey \ "clientId").as[String] mustBe keyring.apiKey.clientId
      (createdApikey \ "metadata" \ "source").as[String] mustBe
        "active-subscription"
      (createdApikey \ "enabled").as[Boolean] mustBe true

      val jobInfo = Await.result(
        daikokuComponents.env.dataStore.JobInformationRepo
          .forTenant(tenant.id)
          .findById(
            DatastoreId(
              s"${JobName.ApiKeySynchronization.value}-${tenant.id.value}"
            )
          ),
        10.seconds
      )
      jobInfo.map(_.status) mustBe Some(JobStatus.Completed)
      jobInfo.map(_.totalProcessed) mustBe Some(BigDecimal(1))
    }

    "correctly sync customMetadata when all values are strings" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "region",
                  possibleValues = Set("eu-west", "eu-east")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerSubscription = ApiSubscription(
        keyring = keyring.id,
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("env" -> "prod").some,
        metadata = Json.obj("region" -> "eu-west").some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions = Seq(consumerSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val metadata =
        getApkMetadataFromOtoroshi(keyring.apiKey.clientId)
      metadata.getOrElse("env", "") mustBe "prod"
      metadata.getOrElse("region", "") mustBe "eu-west"
    }

    "correctly sync customMetadata when some values are not just string" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "region",
                  possibleValues = Set("eu-west", "eu-east")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerSubscription = ApiSubscription(
        keyring = keyring.id,
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("env" -> "prod").some,
        metadata = Json
          .obj(
            "region" -> "eu-west",
            "isHuman" -> false,
            "count" -> 42,
            "obj" -> Json.obj("foo" -> "bar"),
            "nullValue" -> JsNull
          )
          .some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions = Seq(consumerSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val metadata =
        getApkMetadataFromOtoroshi(keyring.apiKey.clientId)

      metadata.getOrElse("env", "") mustBe "prod"
      metadata.getOrElse("region", "") mustBe "eu-west"
      metadata.getOrElse("isHuman", "") mustBe "false"
      metadata.getOrElse("count", "") mustBe "42"
      metadata.getOrElse("obj", "") mustBe "{\"foo\":\"bar\"}"
      metadata.getOrElse("nullValue", "") mustBe ""
    }

    "correctly sync when customMetadata is absent or empty" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "region",
                  possibleValues = Set("eu-west", "eu-east")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerSubscription = ApiSubscription(
        keyring = keyring.id,
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev")
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions = Seq(consumerSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val metadata =
        getApkMetadataFromOtoroshi(keyring.apiKey.clientId)

      metadata.getOrElse("env", "") mustBe "prod"
    }

    "correctly merge metadata in aggregated subscriptions when child has boolean values" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "region",
                  possibleValues = Set("eu-west", "eu-east")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val childDevPlan = UsagePlan(
        id = UsagePlanId("child.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(childRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod", "type" -> "child"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "usage",
                  possibleValues = Set("cron", "api")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val childApi = defaultApi.api.copy(
        id = ApiId("child-id"),
        name = "child API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(childDevPlan.id),
        defaultUsagePlan = childDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerParentDevSubscription = ApiSubscription(
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("region" -> "eu-west").some,
        keyring = keyring.id
      )
      val consumerChildDevSubscription = ApiSubscription(
        id = ApiSubscriptionId("consumer-child-dev"),
        tenant = tenant.id,
        plan = childDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = childApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        keyring = keyring.id,
        customMetadata = Json.obj("usage" -> "cron", "isCron" -> true).some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi, childApi),
        usagePlans = Seq(parentDevPlan, childDevPlan),
        subscriptions =
          Seq(consumerParentDevSubscription, consumerChildDevSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val metadata = getApkMetadataFromOtoroshi(
        keyring.apiKey.clientId
      )

      metadata.getOrElse("env", "") mustBe "prod"
      metadata.getOrElse("type", "") mustBe "child"
      metadata.getOrElse("usage", "") mustBe "cron"
      metadata.getOrElse("region", "") mustBe "eu-west"
      metadata.getOrElse("isCron", "") mustBe "true"
    }

    "preserve other subscriptions metadata when one child plan is missing" in {

      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "region",
                  possibleValues = Set("eu-west", "eu-east")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val childDevPlanId = UsagePlanId("child.dev")
      // no need to save childDevPlan, he is missing ;)

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val childApi = defaultApi.api.copy(
        id = ApiId("child-id"),
        name = "child API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(childDevPlanId),
        defaultUsagePlan = childDevPlanId.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerParentDevSubscription = ApiSubscription(
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("region" -> "eu-west").some,
        keyring = keyring.id
      )
      val consumerChildDevSubscription = ApiSubscription(
        id = ApiSubscriptionId("consumer-child-dev"),
        tenant = tenant.id,
        plan = childDevPlanId,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = childApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        keyring = keyring.id,
        customMetadata = Json.obj("usage" -> "cron", "isCron" -> true).some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi, childApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions =
          Seq(consumerParentDevSubscription, consumerChildDevSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val metadata = getApkMetadataFromOtoroshi(
        keyring.apiKey.clientId
      )

      metadata.getOrElse("env", "") mustBe "prod"
      metadata.getOrElse("region", "") mustBe "eu-west"
      metadata.get("type") mustBe None
      metadata.get("usage") mustBe None
    }

    "preserve Otoroshi-native metadata not managed by Daikoku after sync" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("env" -> "prod"),
              customMetadata = Seq(
                CustomMetadata(
                  key = "region",
                  possibleValues = Set("eu-west", "eu-east")
                )
              )
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerSubscription = ApiSubscription(
        keyring = keyring.id,
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("env" -> "prod").some,
        metadata = Json.obj("region" -> "eu-west").some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions = Seq(consumerSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      val updateMetaInOto = httpJsonCallBlocking(
        path = s"/apis/apim.otoroshi.io/v1/apikeys/${keyring.apiKey.clientId}",
        method = "PATCH",
        baseUrl = "http://otoroshi-api.oto.tools",
        headers = Map(
          "Otoroshi-Client-Id" -> otoroshiAdminApiKey.clientId,
          "Otoroshi-Client-Secret" -> otoroshiAdminApiKey.clientSecret,
          "Host" -> "otoroshi-api.oto.tools",
          "Content-Type" -> "application/json",
          "Accept" -> "application/json"
        ),
        port = container.mappedPort(8080),
        body = Json
          .parse("""
            |[
            |    {
            |        "op": "add",
            |        "path": "/metadata/meta_from_oto",
            |        "value": "foo"
            |    }
            |]
            |""".stripMargin)
          .some
      )(using tenant, session)
      updateMetaInOto.status mustBe 200

      triggerSyncJob(session)

      val metadata =
        getApkMetadataFromOtoroshi(keyring.apiKey.clientId)
      metadata.getOrElse("env", "") mustBe "prod"
      metadata.getOrElse("region", "") mustBe "eu-west"
      metadata.getOrElse("meta_from_oto", "") mustBe "foo"

    }

    "correctly sync tags" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              tags = Json.arr(JsString("prod"), JsString("important")),
              metadata = Json.obj("env" -> "prod")
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerSubscription = ApiSubscription(
        keyring = keyring.id,
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("env" -> "prod").some,
        metadata = Json.obj("region" -> "eu-west").some,
        tags = Set("foo", "bar").some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions = Seq(consumerSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val respPreVerifOtoParent = httpJsonCallBlocking(
        path = s"/api/apikeys/${keyring.apiKey.clientId}",
        baseUrl = "http://otoroshi-api.oto.tools",
        headers = Map(
          "Otoroshi-Client-Id" -> otoroshiAdminApiKey.clientId,
          "Otoroshi-Client-Secret" -> otoroshiAdminApiKey.clientSecret,
          "Host" -> "otoroshi-api.oto.tools"
        ),
        port = container.mappedPort(8080)
      )(using tenant, session)

      val metadataJson = (respPreVerifOtoParent.json \ "metadata").as[JsObject]
      (metadataJson \ "env").as[String] mustBe "prod"
      (metadataJson \ "region").as[String] mustBe "eu-west"

      val tagsJson = (respPreVerifOtoParent.json \ "tags").as[JsArray]

      tagsJson.value
        .map(_.as[String])
        .forall(Seq("prod", "important", "foo", "bar").contains) mustBe true

    }

    "correctly sync metadata with expression language" in {
      val parentDevPlan = UsagePlan(
        id = UsagePlanId("parent.dev"),
        tenant = tenant.id,
        customName = "dev",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            otoroshiSettings = containerizedOtoroshi,
            authorizedEntities = Some(
              AuthorizedEntities(
                routes = Set(OtoroshiRouteId(parentRouteId))
              )
            ),
            apikeyCustomization = ApikeyCustomization(
              metadata = Json.obj("team" -> "${team.name}")
            )
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false),
        aggregationApiKeysSecurity = Some(true)
      )

      val parentApi = defaultApi.api.copy(
        id = ApiId("parent-id"),
        name = "parent API",
        team = teamOwnerId,
        possibleUsagePlans = Seq(parentDevPlan.id),
        defaultUsagePlan = parentDevPlan.id.some
      )

      val keyring = Keyring(
        id = KeyringId("test-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = parentApiKey,
        otoroshiSettings =
          KeyringOtoroshiBinding.Otoroshi(containerizedOtoroshi),
        createdAt = DateTime.now(),
        customName = "teamConsumer-apiName-planName-firstKeyring",
        integrationToken = "test"
      )
      val consumerSubscription = ApiSubscription(
        keyring = keyring.id,
        id = ApiSubscriptionId("consumer-parent-dev"),
        tenant = tenant.id,
        plan = parentDevPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = parentApi.id,
        by = user.id,
        customName = Some("Parent dev"),
        customMetadata = Json.obj("env" -> "prod").some,
        metadata = Json.obj("region" -> "eu-west").some
      )

      setupEnvBlocking(
        tenants = Seq(
          tenant.copy(
            otoroshiSettings = Set(
              OtoroshiSettings(
                id = containerizedOtoroshi,
                url =
                  s"http://otoroshi.oto.tools:${container.mappedPort(8080)}",
                host = "otoroshi-api.oto.tools",
                clientSecret = otoroshiAdminApiKey.clientSecret,
                clientId = otoroshiAdminApiKey.clientId
              )
            )
          )
        ),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(parentApi),
        usagePlans = Seq(parentDevPlan),
        subscriptions = Seq(consumerSubscription),
        keyrings = Seq(keyring)
      )

      val session = loginWithBlocking(userAdmin, tenant)
      triggerSyncJob(session)

      val metadata =
        getApkMetadataFromOtoroshi(keyring.apiKey.clientId)
      metadata.getOrElse("team", "") mustBe teamConsumer.name

    }

    "migrate matching service refs for plans, testing configs, and teams without updating testing keys" in {
      val migratedTenant = containerizedTenant
      val settings = migratedTenant.otoroshiSettings.head
      val serviceId = OtoroshiServiceId(parentRouteId)
      val routeId = OtoroshiRouteId(parentRouteId)
      val serviceOnly = AuthorizedEntities(services = Set(serviceId))
      val serviceAndRoute =
        AuthorizedEntities(services = Set(serviceId), routes = Set(routeId))
      val routeOnly = AuthorizedEntities(routes = Set(routeId))
      val witnessServices =
        AuthorizedEntities(services = Set(serviceId, OtoroshiServiceId(childRouteId)))
      val witnessRoutes =
        AuthorizedEntities(routes = Set(routeId, OtoroshiRouteId(childRouteId)))
      val witnessPlanId = UsagePlanId("service-route-witness")
      val matchingPlanId = UsagePlanId("service-route-matching")
      val otherSettingsId = OtoroshiSettingsId("other-settings")
      val teamGrant = TeamAuthorizedEntities(settings.id, serviceAndRoute)
      val otherSettingsGrant = TeamAuthorizedEntities(otherSettingsId, serviceOnly)
      val ownerWithGrants = teamOwner.copy(
        authorizedOtoroshiEntities = Some(Seq(teamGrant, otherSettingsGrant))
      )
      val otherTenantTeam = ownerWithGrants.copy(
        id = TeamId("service-route-other-tenant-team"),
        tenant = tenant2.id
      )
      val witnessPlan = UsagePlan(
        id = witnessPlanId,
        tenant = tenant.id,
        customName = "service-route-witness",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(settings.id, Some(witnessServices))
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false)
      )
      val matchingPlan = witnessPlan.copy(
        id = matchingPlanId,
        customName = "service-route-matching",
        otoroshiTarget =
          Some(OtoroshiTarget(settings.id, Some(serviceAndRoute)))
      )
      val otherSettingsPlan = witnessPlan.copy(
        id = UsagePlanId("service-route-other-settings"),
        customName = "service-route-other-settings",
        otoroshiTarget =
          Some(OtoroshiTarget(otherSettingsId, Some(serviceOnly)))
      )
      val witnessApi = defaultApi.api.copy(
        id = ApiId("service-route-witness-api"),
        name = "service route witness",
        team = teamOwnerId,
        possibleUsagePlans = Seq(witnessPlanId),
        defaultUsagePlan = Some(witnessPlanId),
        testing = Some(testing(settings.id, serviceAndRoute, "testing-valid"))
      )
      val matchingApi = defaultApi.api.copy(
        id = ApiId("service-route-matching-api"),
        name = "service route matching",
        team = teamOwnerId,
        testing = Some(testing(settings.id, serviceOnly, "testing-missing"))
      )
      val otherSettingsApi = defaultApi.api.copy(
        id = ApiId("service-route-other-settings-api"),
        name = "service route other settings",
        team = teamOwnerId,
        testing = Some(testing(otherSettingsId, serviceOnly, "testing-other"))
      )
      val keyring = Keyring(
        id = KeyringId("service-route-witness-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = OtoroshiApiKey(
          clientName = "service-route-witness",
          clientId = "service-route-witness-key",
          clientSecret = "service-route-witness-secret"
        ),
        otoroshiSettings = KeyringOtoroshiBinding.Otoroshi(settings.id),
        createdAt = DateTime.now(),
        customName = "service-route-witness",
        integrationToken = "service-route-witness"
      )
      val subscription = ApiSubscription(
        id = ApiSubscriptionId("service-route-witness-subscription"),
        tenant = tenant.id,
        keyring = keyring.id,
        plan = witnessPlanId,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = witnessApi.id,
        by = user.id,
        customName = Some("service route witness")
      )

      setupEnvBlocking(
        tenants = Seq(migratedTenant, tenant2),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, ownerWithGrants, teamConsumer, otherTenantTeam),
        apis = Seq(witnessApi, matchingApi, otherSettingsApi),
        usagePlans = Seq(witnessPlan, matchingPlan, otherSettingsPlan),
        subscriptions = Seq(subscription),
        keyrings = Seq(keyring)
      )

      createOtoroshiKey(
        settings,
        ActualOtoroshiApiKey(
          clientId = keyring.apiKey.clientId,
          clientSecret = keyring.apiKey.clientSecret,
          clientName = keyring.apiKey.clientName,
          authorizedEntities = witnessRoutes,
          throttlingQuota = 1L,
          rotation = None
        )
      )
      createOtoroshiKey(
        settings,
        ActualOtoroshiApiKey(
          clientId = "testing-valid",
          clientSecret = "testing-valid-secret",
          clientName = "testing-valid",
          authorizedEntities = serviceAndRoute,
          rotation = None
        )
      )

      triggerSyncJob(loginWithBlocking(userAdmin, tenant))

      val migratedWitnessPlan = Await
        .result(
          daikokuComponents.env.dataStore.usagePlanRepo
            .forTenant(tenant)
            .findById(witnessPlanId),
          10.seconds
        )
        .get
      val migratedMatchingPlan = Await
        .result(
          daikokuComponents.env.dataStore.usagePlanRepo
            .forTenant(tenant)
            .findById(matchingPlanId),
          10.seconds
        )
        .get
      migratedWitnessPlan.otoroshiTarget.get.authorizedEntities.get mustBe
        witnessRoutes
      migratedMatchingPlan.otoroshiTarget.get.authorizedEntities.get mustBe
        routeOnly
      Await
        .result(
          daikokuComponents.env.dataStore.usagePlanRepo
            .forTenant(tenant)
            .findById(otherSettingsPlan.id),
          10.seconds
        )
        .get
        .otoroshiTarget
        .get
        .authorizedEntities
        .get mustBe serviceOnly

      val migratedWitnessApi = Await
        .result(
          daikokuComponents.env.dataStore.apiRepo
            .forTenant(tenant)
            .findById(witnessApi.id),
          10.seconds
        )
        .get
      val migratedMatchingApi = Await
        .result(
          daikokuComponents.env.dataStore.apiRepo
            .forTenant(tenant)
            .findById(matchingApi.id),
          10.seconds
        )
        .get
      val unchangedOtherSettingsApi = Await
        .result(
          daikokuComponents.env.dataStore.apiRepo
            .forTenant(tenant)
            .findById(otherSettingsApi.id),
          10.seconds
        )
        .get
      migratedWitnessApi.testing.get.config.get.authorizedEntities mustBe
        routeOnly
      migratedMatchingApi.testing.get.config.get.authorizedEntities mustBe
        routeOnly
      unchangedOtherSettingsApi.testing.get.config.get.authorizedEntities mustBe
        serviceOnly

      val teamRepo = daikokuComponents.env.dataStore.teamRepo
      val migratedOwner = Await.result(
        teamRepo.forTenant(tenant).findById(ownerWithGrants.id),
        10.seconds
      ).get
      migratedOwner.authorizedOtoroshiEntities mustBe Some(
        Seq(teamGrant.copy(authorizedEntities = routeOnly), otherSettingsGrant)
      )
      val unchangedOtherTenantTeam = Await.result(
        teamRepo.forTenant(tenant2).findById(otherTenantTeam.id),
        10.seconds
      ).get
      unchangedOtherTenantTeam.authorizedOtoroshiEntities mustBe
        otherTenantTeam.authorizedOtoroshiEntities

      getOtoroshiKey(settings, "testing-valid").authorizedEntities mustBe
        serviceAndRoute
      getOtoroshiKey(
        settings,
        keyring.apiKey.clientId
      ).authorizedEntities mustBe
        witnessRoutes

      val jobInfo = Await.result(
        daikokuComponents.env.dataStore.JobInformationRepo
          .forTenant(tenant.id)
          .findById(
            DatastoreId(
              s"${JobName.ApiKeySynchronization.value}-${tenant.id.value}"
            )
          ),
        10.seconds
      )
      jobInfo.map(_.status) mustBe Some(JobStatus.Completed)
    }

    "not migrate when the current key has both refs or no same-id route" in {
      val migratedTenant = containerizedTenant
      val settings = migratedTenant.otoroshiSettings.head
      val firstService = OtoroshiServiceId(parentRouteId)
      val firstRoute = OtoroshiRouteId(parentRouteId)
      val otherService = OtoroshiServiceId(childRouteId)
      val otherRoute = OtoroshiRouteId(otherRouteId)
      val firstPlan = UsagePlan(
        id = UsagePlanId("service-route-both-plan"),
        tenant = tenant.id,
        customName = "service-route-both",
        customDescription = None,
        otoroshiTarget = Some(
          OtoroshiTarget(
            settings.id,
            Some(AuthorizedEntities(services = Set(firstService)))
          )
        ),
        allowMultipleKeys = Some(false),
        subscriptionProcess = SubscriptionProcess(),
        integrationProcess = IntegrationProcess.ApiKey,
        autoRotation = Some(false)
      )
      val secondPlan = firstPlan.copy(
        id = UsagePlanId("service-route-no-match-plan"),
        customName = "service-route-no-match",
        otoroshiTarget = Some(
          OtoroshiTarget(
            settings.id,
            Some(AuthorizedEntities(services = Set(otherService)))
          )
        )
      )
      val firstApi = defaultApi.api.copy(
        id = ApiId("service-route-both-api"),
        name = "service route both",
        team = teamOwnerId,
        possibleUsagePlans = Seq(firstPlan.id),
        defaultUsagePlan = Some(firstPlan.id)
      )
      val secondApi = defaultApi.api.copy(
        id = ApiId("service-route-no-match-api"),
        name = "service route no match",
        team = teamOwnerId,
        possibleUsagePlans = Seq(secondPlan.id),
        defaultUsagePlan = Some(secondPlan.id)
      )
      val firstKeyring = Keyring(
        id = KeyringId("service-route-both-keyring"),
        tenant = tenant.id,
        team = teamConsumerId,
        apiKey = OtoroshiApiKey("both", "service-route-both-key", "secret"),
        otoroshiSettings = KeyringOtoroshiBinding.Otoroshi(settings.id),
        createdAt = DateTime.now(),
        customName = "both",
        integrationToken = "both"
      )
      val secondKeyring = firstKeyring.copy(
        id = KeyringId("service-route-no-match-keyring"),
        apiKey =
          OtoroshiApiKey("no-match", "service-route-no-match-key", "secret"),
        customName = "no-match",
        integrationToken = "no-match"
      )
      val firstSubscription = ApiSubscription(
        id = ApiSubscriptionId("service-route-both-subscription"),
        tenant = tenant.id,
        keyring = firstKeyring.id,
        plan = firstPlan.id,
        createdAt = DateTime.now(),
        team = teamConsumerId,
        api = firstApi.id,
        by = user.id,
        customName = Some("both")
      )
      val secondSubscription = firstSubscription.copy(
        id = ApiSubscriptionId("service-route-no-match-subscription"),
        keyring = secondKeyring.id,
        plan = secondPlan.id,
        api = secondApi.id,
        customName = Some("no-match")
      )

      setupEnvBlocking(
        tenants = Seq(migratedTenant),
        users = Seq(tenantAdmin, userAdmin, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(firstApi, secondApi),
        usagePlans = Seq(firstPlan, secondPlan),
        subscriptions = Seq(firstSubscription, secondSubscription),
        keyrings = Seq(firstKeyring, secondKeyring)
      )
      createOtoroshiKey(
        settings,
        ActualOtoroshiApiKey(
          clientId = firstKeyring.apiKey.clientId,
          clientSecret = firstKeyring.apiKey.clientSecret,
          clientName = firstKeyring.apiKey.clientName,
          authorizedEntities = AuthorizedEntities(
            services = Set(firstService),
            routes = Set(firstRoute)
          ),
          rotation = None
        )
      )
      createOtoroshiKey(
        settings,
        ActualOtoroshiApiKey(
          clientId = secondKeyring.apiKey.clientId,
          clientSecret = secondKeyring.apiKey.clientSecret,
          clientName = secondKeyring.apiKey.clientName,
          authorizedEntities = AuthorizedEntities(routes = Set(otherRoute)),
          rotation = None
        )
      )

      triggerSyncJob(loginWithBlocking(userAdmin, tenant))

      Await
        .result(
          daikokuComponents.env.dataStore.usagePlanRepo
            .forTenant(tenant)
            .findById(firstPlan.id),
          10.seconds
        )
        .get
        .otoroshiTarget
        .get
        .authorizedEntities
        .get
        .services must contain(
        firstService
      )
      Await
        .result(
          daikokuComponents.env.dataStore.usagePlanRepo
            .forTenant(tenant)
            .findById(secondPlan.id),
          10.seconds
        )
        .get
        .otoroshiTarget
        .get
        .authorizedEntities
        .get
        .services must contain(
        otherService
      )
    }
  }
}
