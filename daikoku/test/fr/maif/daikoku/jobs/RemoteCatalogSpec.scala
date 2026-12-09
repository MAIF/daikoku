package fr.maif.daikoku.jobs

import cats.implicits.catsSyntaxOptionId
import fr.maif.daikoku.domain.*
import fr.maif.daikoku.services.CmsPage
import fr.maif.daikoku.services.catalog.{
  RemoteCatalogEngine,
  RemoteContentParser
}
import fr.maif.daikoku.testUtils.DaikokuSpecHelper
import org.scalatest.concurrent.{Eventually, IntegrationPatience}
import org.joda.time.DateTime
import org.scalatest.{BeforeAndAfter, BeforeAndAfterEach, OptionValues}
import org.scalatestplus.play.PlaySpec
import play.api.libs.json.{JsArray, JsNull, JsObject, JsValue, Json}
import play.api.libs.ws.WSBodyReadables._
import play.api.libs.ws.WSResponse

import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.Base64
import scala.concurrent.duration.*
import scala.concurrent.Await

class RemoteCatalogSpec
    extends PlaySpec
    with DaikokuSpecHelper
    with IntegrationPatience
    with Eventually
    with OptionValues
    with BeforeAndAfter {

  private def job = daikokuComponents.remoteCatalogJob

  before {
    setupEnvBlocking(tenants = Seq(tenant))
    // flush() does not touch JobInformation, so we reset it ourselves.
    Await.result(
      daikokuComponents.env.dataStore.JobInformationRepo
        .forAllTenant()
        .deleteAll(),
      10.seconds
    )
  }

  def getAdminApiHeader(adminApiKeyring: Keyring): Map[String, String] =
    Map("Authorization" -> s"Basic ${Base64.getEncoder.encodeToString(
        s"${adminApiKeyring.apiKey.clientId}:${adminApiKeyring.apiKey.clientSecret}".getBytes()
      )}")

  private def jobRepo =
    daikokuComponents.env.dataStore.JobInformationRepo.forTenant(tenant.id)

  private def aTeam(id: String, name: String): Team =
    Team(
      id = TeamId(id),
      tenant = tenant.id,
      `type` = TeamType.Organization,
      name = name,
      description = "",
      users = Set.empty,
      contact = s"$id@acme.io"
    )

  private def teamDoc(t: Team): JsObject =
    t.asJson.as[JsObject] ++ Json.obj("kind" -> "team")

  // e.g. teamWithMembersFile("team-weather", Json.obj("email" -> "bob@acme.io", "teamPermission" -> "User"))
  private def teamWithMembersFile(id: String, members: JsObject*): String = {
    val team = teamDoc(aTeam(id, "Weather")) ++
      Json.obj("users" -> JsArray(members))

    writeFile(Json.stringify(team))
  }

  private def memberByEmail(email: String): JsObject =
    Json.obj("email" -> email, "teamPermission" -> "Administrator")

  // e.g. personalTeamDoc("team-alice", memberByEmail("alice@acme.io"))
  private def personalTeamDoc(id: String, members: JsObject*): JsObject =
    teamDoc(aTeam(id, "Personal").copy(`type` = TeamType.Personal)) ++
      Json.obj("users" -> JsArray(members))

  private def memberIds(teamId: String): Seq[String] =
    (getTeam(teamId).json \ "users")
      .as[Seq[JsObject]]
      .map(member => (member \ "userId").as[String])

  // e.g. Map("user-1" -> "Administrator")
  private def memberPermissions(teamId: String): Map[String, String] =
    (getTeam(teamId).json \ "users")
      .as[Seq[JsObject]]
      .map { member =>
        (member \ "userId").as[String] -> (member \ "teamPermission").as[String]
      }
      .toMap

  private def userByEmail(email: String): Option[User] =
    Await.result(
      daikokuComponents.env.dataStore.userRepo.findByEmail(email),
      10.seconds
    )

  // the users a run reports as created, e.g. Seq("bob@acme.io")
  private def createdUserEmails(run: WSResponse): Seq[String] =
    (run.json \ "created")
      .as[Seq[JsObject]]
      .filter(entity => (entity \ "kind").as[String] == "user")
      .map(entity => (entity \ "name").as[String])

  private def planDoc(p: UsagePlan): JsObject =
    p.asJson.as[JsObject] ++ Json.obj("kind" -> "usage-plan")

  private def apiDoc(a: Api): JsObject =
    a.asJson.as[JsObject] ++ Json.obj("kind" -> "api")

  private def cmsPageDoc(p: CmsPage): JsObject =
    p.asJson.as[JsObject] ++ Json.obj("kind" -> "cms-page")

  // what a user writes in a catalog: no secret, Daikoku generates them
  private def keyringDoc(
      id: String,
      name: String,
      clientSecret: String = "secret-1"
  ): JsObject =
    Json.obj(
      "kind" -> "keyring",
      "_id" -> id,
      "_tenant" -> tenant.id.value,
      "team" -> defaultAdminTeam.id.value,
      "customName" -> name,
      "otoroshiSettings" -> Json.obj("type" -> "Internal"),
      "apiKey" -> Json.obj(
        "clientName" -> s"$id-client",
        "clientId" -> s"$id-client-id",
        "clientSecret" -> clientSecret
      ),
      "integrationToken" -> s"$id-token",
      "createdAt" -> 1760000000000L
    )

  private val catalogTag = Map("created_by" -> "remote_catalog=cat-file")

  private val consumerKeyring = adminApiKeyring.copy(
    id = KeyringId("keyring-consumer"),
    team = teamConsumer.id,
    customName = "Consumer keyring",
    apiKey = OtoroshiApiKey(
      clientName = "consumer-client",
      clientId = "consumer-client-id",
      clientSecret = "consumer-client-secret"
    ),
    integrationToken = "consumer-integration-token"
  )

  private val consumerSubscription = adminApiSubscription.copy(
    id = ApiSubscriptionId("subscription-consumer"),
    api = defaultApi.api.id,
    plan = defaultApi.plans.head.id,
    team = teamConsumer.id,
    keyring = consumerKeyring.id,
    by = userAdmin.id,
    customName = Some("Consumer key")
  )

  // an api of the admin team exposing a single plan
  private def apiWithOnePlan(version: String): (Api, UsagePlan) = {
    val generated =
      generateApi(version, tenant.id, defaultAdminTeam.id, Seq.empty)
    val plan = generated.plans.head.copy(
      id = UsagePlanId(s"plan-$version"),
      customName = s"plan $version"
    )
    val api = generated.api.copy(
      possibleUsagePlans = Seq(plan.id),
      defaultUsagePlan = Some(plan.id)
    )

    (api, plan)
  }

  private def multiKindCatalog(path: String): RemoteCatalog =
    fileCatalog("cat-file", path).copy(allowedKinds =
      RemoteCatalogEngine.kindOrder.toSet
    )

  private def writeFile(content: String): String = {
    val p = Files.createTempFile("daikoku-catalog", ".json")
    Files.write(p, content.getBytes(StandardCharsets.UTF_8))
    p.toAbsolutePath.toString
  }

  private def writeDir(files: Map[String, String]): java.nio.file.Path = {
    val dir = Files.createTempDirectory("daikoku-catalog")
    files.foreach { case (name, content) =>
      val target = dir.resolve(name)
      Files.createDirectories(target.getParent)
      Files.write(target, content.getBytes(StandardCharsets.UTF_8))
    }
    dir
  }

  private def fileCatalog(id: String, path: String): RemoteCatalog =
    RemoteCatalog(
      id = RemoteCatalogId(id),
      tenant = tenant.id,
      name = "test catalog",
      source =
        RemoteCatalogSource(kind = "file", config = Json.obj("path" -> path)),
      scheduling = RemoteCatalogScheduling(enabled = true),
      allowedKinds = Set("team")
    )

  // team-a at the root of the folder, team-b in a subfolder
  private def nestedFolderCatalog(recursive: Boolean): RemoteCatalog = {
    val dir = writeDir(
      Map(
        "team-a.json" -> Json.stringify(teamDoc(aTeam("team-a", "A"))),
        "sub/team-b.json" -> Json.stringify(teamDoc(aTeam("team-b", "B")))
      )
    ).toAbsolutePath.toString

    fileCatalog("cat-file", dir).copy(source =
      RemoteCatalogSource(
        kind = "file",
        config = Json.obj("path" -> dir, "recursive" -> recursive)
      )
    )
  }

  private def runNow(t: Tenant, runBy: Runner = Runner.Scheduler): JobOutcome =
    Await.result(job.run(t, runBy), 15.seconds)

  private def reload(): Option[JobInformation] =
    Await.result(
      jobRepo.findById(
        DatastoreId(s"${JobName.RemoteCatalog.value}-${tenant.id.value}")
      ),
      10.seconds
    )

  private def teamRepo =
    daikokuComponents.env.dataStore.teamRepo.forTenant(tenant.id)

  private def loadTeam(id: String): Option[Team] =
    Await.result(teamRepo.findById(id), 10.seconds)

  private def outcomeName(o: JobOutcome): String = o match {
    case _: JobOutcome.Skipped            => "skipped"
    case _: JobOutcome.Completed          => "completed"
    case _: JobOutcome.PartiallyCompleted => "partial"
    case _: JobOutcome.Failed             => "failed"
  }

  private def rewriteFile(path: String, content: String): Unit =
    Files.write(
      java.nio.file.Paths.get(path),
      content.getBytes(StandardCharsets.UTF_8)
    )

  private def seedRunningJob(): Unit =
    Await.result(
      jobRepo.save(
        JobInformation(
          id =
            DatastoreId(s"${JobName.RemoteCatalog.value}-${tenant.id.value}"),
          tenant = tenant.id,
          jobName = JobName.RemoteCatalog,
          lockedBy = "seed",
          lockedAt = DateTime.now(),
          expiresAt = DateTime.now().plusMinutes(5),
          cursor = 0,
          startedAt = DateTime.now(),
          lastBatchAt = DateTime.now(),
          status = JobStatus.Running
        )
      ),
      10.seconds
    )

  private def deployCall(catalogId: String, action: String): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/remote-catalogs/$catalogId/$action",
      method = "POST",
      headers = getAdminApiHeader(adminApiKeyring),
      body = Json.obj().some
    )(using tenant)

  private def historyCall(session: UserSession, catalogId: String): WSResponse =
    httpJsonCallBlocking(
      path =
        s"/api/tenants/${tenant.id.value}/remote-catalogs/$catalogId/history"
    )(using tenant, session)

  private def getTeam(id: String): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/teams/$id",
      method = "GET",
      headers = getAdminApiHeader(adminApiKeyring)
    )(using tenant)

  private def getApi(id: String): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/apis/$id",
      method = "GET",
      headers = getAdminApiHeader(adminApiKeyring)
    )(using tenant)

  private def getPlan(id: String): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/usage-plans/$id",
      method = "GET",
      headers = getAdminApiHeader(adminApiKeyring)
    )(using tenant)

  private def getCmsPage(id: String): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/cms-pages/$id",
      method = "GET",
      headers = getAdminApiHeader(adminApiKeyring)
    )(using tenant)

  private def getKeyring(id: String): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/keyrings/$id",
      method = "GET",
      headers = getAdminApiHeader(adminApiKeyring)
    )(using tenant)

  private def exportFiles(all: Boolean): Map[String, String] = {
    val resp = httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/remote-catalogs/_export?all=$all",
      method = "GET",
      headers = getAdminApiHeader(adminApiKeyring)
    )(using tenant)
    resp.status mustBe 200

    unzip(resp)
  }

  // e.g. Map("team/team-a.yaml" -> "apiVersion: daikoku.io/v1\nkind: team\nspec: ...")
  private def unzip(resp: WSResponse): Map[String, String] = {
    val zip = new java.util.zip.ZipInputStream(
      new java.io.ByteArrayInputStream(resp.bodyAsBytes.toArray)
    )
    Iterator
      .continually(zip.getNextEntry)
      .takeWhile(_ != null)
      .map(entry =>
        entry.getName -> new String(zip.readAllBytes(), StandardCharsets.UTF_8)
      )
      .toMap
  }

  // e.g. exportCall(session, "kind=api&id=api-weather&children=true&format=yaml")
  private def exportCall(session: UserSession, query: String): WSResponse =
    httpJsonCallBlocking(
      path = s"/api/tenants/${tenant.id.value}/remote-catalogs/_export?$query"
    )(using tenant, session)

  // e.g. Seq("api" -> "api-weather", "usage-plan" -> "plan-free")
  private def yamlDocuments(resp: WSResponse): Seq[(String, String)] =
    RemoteContentParser
      .parseRawContent(resp.body, "export")
      .toOption
      .value
      .map(entity => entity.kind -> entity.id)

  private def validateFiles(
      catalogId: String,
      files: Map[String, String]
  ): WSResponse =
    httpJsonCallWithoutSessionBlocking(
      path = s"/admin-api/remote-catalogs/$catalogId/_validate",
      method = "POST",
      headers = getAdminApiHeader(adminApiKeyring),
      body = filesBody(files).some
    )(using tenant)

  private def filesBody(files: Map[String, String]): JsArray =
    JsArray(files.toSeq.map { case (path, content) =>
      Json.obj("path" -> path, "content" -> content)
    })

  private def loadCall(
      session: UserSession,
      files: Map[String, String],
      dryRun: Boolean
  ): WSResponse =
    httpJsonCallBlocking(
      path =
        s"/api/tenants/${tenant.id.value}/remote-catalogs/_load?dryRun=$dryRun",
      method = "POST",
      body = filesBody(files).some
    )(using tenant, session)

  private def errorMessages(resp: WSResponse): Seq[String] =
    (resp.json \ "errors")
      .as[Seq[JsObject]]
      .map(e => (e \ "message").as[String])

  private def kindResult(resp: WSResponse, kind: String): JsObject = {
    def countOf(action: String): Int =
      (resp.json \ action)
        .as[Seq[JsObject]]
        .count(entity => (entity \ "kind").as[String] == kind)

    Json.obj(
      "created" -> countOf("created"),
      "updated" -> countOf("updated"),
      "deleted" -> countOf("deleted"),
      "detached" -> countOf("detached")
    )
  }

  private def idsOf(run: JsValue, action: String): Seq[String] =
    (run \ action).as[Seq[JsObject]].map(entity => (entity \ "id").as[String])

  // RemoteContentParser coverage lives in the pure unit spec
  // fr.maif.daikoku.services.catalog.RemoteContentParserSpec (no DB needed).

  "Remote catalog (file source)" should {
    "deploy a team and tag it with created_by" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (kindResult(deploy, "team") \ "created").as[Int] mustBe 1

      val get = getTeam("team-weather")
      get.status mustBe 200
      (get.json \ "metadata" \ "created_by")
        .as[String] mustBe "remote_catalog=cat-file"
    }

    "be idempotent: re-deploying identical content changes nothing" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val firstResponse = deployCall("cat-file", "_deploy")
      firstResponse.status mustBe 200
      (kindResult(firstResponse, "team") \ "created").as[Int] mustBe 1

      val secondResponse = deployCall("cat-file", "_deploy")
      secondResponse.status mustBe 200
      val second = kindResult(secondResponse, "team")
      (second \ "created").as[Int] mustBe 0
      (second \ "updated").as[Int] mustBe 0
    }

    "update only when content actually changes" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      deployCall("cat-file", "_deploy").status mustBe 200
      Files.write(
        java.nio.file.Paths.get(path),
        Json
          .stringify(teamDoc(aTeam("team-weather", "Weather Renamed")))
          .getBytes(StandardCharsets.UTF_8)
      )
      (kindResult(deployCall("cat-file", "_deploy"), "team") \ "updated")
        .as[Int] mustBe 1
    }

    "delete orphans removed from the source" in {
      val path = writeFile(
        Json.stringify(
          JsArray(
            Seq(teamDoc(aTeam("team-a", "A")), teamDoc(aTeam("team-b", "B")))
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      (kindResult(deployCall("cat-file", "_deploy"), "team") \ "created")
        .as[Int] mustBe 2

      Files.write(
        java.nio.file.Paths.get(path),
        Json
          .stringify(teamDoc(aTeam("team-a", "A")))
          .getBytes(StandardCharsets.UTF_8)
      )

      (kindResult(deployCall("cat-file", "_deploy"), "team") \ "deleted")
        .as[Int] mustBe 1
      getTeam("team-a").status mustBe 200
      getTeam("team-b").status mustBe 404
    }

    "detach instead of delete the entities removed from the source when deletions are off" in {
      val path = writeFile(
        Json.stringify(
          JsArray(
            Seq(teamDoc(aTeam("team-a", "A")), teamDoc(aTeam("team-b", "B")))
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", path).copy(allowDeletions = false)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      deployCall("cat-file", "_deploy").status mustBe 200

      rewriteFile(path, Json.stringify(teamDoc(aTeam("team-a", "A"))))

      val removal = kindResult(deployCall("cat-file", "_deploy"), "team")
      (removal \ "detached").as[Int] mustBe 1
      (removal \ "deleted").as[Int] mustBe 0

      val teamB = getTeam("team-b")
      teamB.status mustBe 200
      (teamB.json \ "metadata" \ "created_by").asOpt[String] mustBe None
    }

    "not apply maxDeletionPercent when deletions are off" in {
      val teams = (1 to 6).map(i => aTeam(s"team-$i", s"Team $i"))
      val path = writeFile(Json.stringify(JsArray(teams.map(teamDoc))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", path).copy(allowDeletions = false)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      deployCall("cat-file", "_deploy").status mustBe 200

      rewriteFile(path, Json.stringify(teamDoc(teams.head)))

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (kindResult(deploy, "team") \ "detached").as[Int] mustBe 5
    }

    "apply nothing when one file of the folder is invalid" in {
      val dir = writeDir(
        Map(
          "team-a.json" -> Json.stringify(teamDoc(aTeam("team-a", "A"))),
          "team-b.json" -> Json.stringify(teamDoc(aTeam("team-b", "B")))
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", dir.toAbsolutePath.toString)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      (kindResult(deployCall("cat-file", "_deploy"), "team") \ "created")
        .as[Int] mustBe 2

      rewriteFile(
        dir.resolve("team-a.json").toString,
        Json.stringify(teamDoc(aTeam("team-a", "A Renamed")))
      )
      rewriteFile(
        dir.resolve("team-b.json").toString,
        Json.stringify(teamDoc(aTeam("team-b", "B")) - "_id")
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400

      val errors = (deploy.json \ "errors").as[Seq[JsObject]]
      errors.map(e => (e \ "message").as[String]) mustBe Seq(
        "Missing required field '_id'"
      )
      (errors.head \ "source").as[String] must endWith("team-b.json")

      getTeam("team-b").status mustBe 200
      (getTeam("team-a").json \ "name").as[String] mustBe "A"
    }

    "read only the first level of a folder by default" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(nestedFolderCatalog(recursive = false)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      (kindResult(deployCall("cat-file", "_deploy"), "team") \ "created")
        .as[Int] mustBe 1
      getTeam("team-a").status mustBe 200
      getTeam("team-b").status mustBe 404
    }

    "read the subfolders when the folder is recursive" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(nestedFolderCatalog(recursive = true)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      (kindResult(deployCall("cat-file", "_deploy"), "team") \ "created")
        .as[Int] mustBe 2
      getTeam("team-a").status mustBe 200
      getTeam("team-b").status mustBe 200
    }

    "refuse a listing entry pointing outside the listing folder" in {
      val dir = writeDir(
        Map(
          "listing/catalog.json" -> Json.stringify(Json.arr("../outside.json")),
          "outside.json" -> Json.stringify(teamDoc(aTeam("team-out", "Out")))
        )
      )
      val listing = dir.resolve("listing/catalog.json").toAbsolutePath.toString
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", listing)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq(
        "Listing entries must stay inside the listing folder (no absolute path, no '..')"
      )
      getTeam("team-out").status mustBe 404
    }

    "resolve a reference to an entity created by the same run, in dry-run" in {
      val (api, plan) = apiWithOnePlan("same-run")
      val path =
        writeFile(Json.stringify(JsArray(Seq(apiDoc(api), planDoc(plan)))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val test = deployCall("cat-file", "_test")
      test.status mustBe 200
      idsOf(test.json, "created") must contain allOf (
        plan.id.value,
        api.id.value
      )

      getPlan(plan.id.value).status mustBe 404
      getApi(api.id.value).status mustBe 404
    }

    "reject a reference to an entity the run would delete, and apply nothing" in {
      val (api, plan) = apiWithOnePlan("removed-plan")
      val managedApi = api.copy(metadata = catalogTag)
      val managedPlan = plan.copy(metadata = catalogTag)
      val path = writeFile(Json.stringify(apiDoc(managedApi)))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        apis = Seq(managedApi),
        usagePlans = Seq(managedPlan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy).exists(
        _.contains(s"Usage Plan (${plan.id.value}) not found")
      ) mustBe true

      getPlan(plan.id.value).status mustBe 200
      getApi(api.id.value).status mustBe 200
    }

    "reject an entity that already exists but is not managed by the catalog" in {
      val manual = aTeam("team-manual", "Created by hand")
      val path = writeFile(
        Json.stringify(teamDoc(aTeam("team-manual", "From the catalog")))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam, manual),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy).exists(
        _.contains("already exists and is not managed by this catalog")
      ) mustBe true

      (getTeam("team-manual").json \ "name").as[String] mustBe "Created by hand"
    }

    "adopt an existing unmanaged entity when adoptExisting is on" in {
      val manual = aTeam("team-manual", "Created by hand")
      val path = writeFile(
        Json.stringify(teamDoc(aTeam("team-manual", "From the catalog")))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", path).copy(adoptExisting = true)),
        teams = Seq(defaultAdminTeam, manual),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (kindResult(deploy, "team") \ "updated").as[Int] mustBe 1

      val team = getTeam("team-manual").json
      (team \ "name").as[String] mustBe "From the catalog"
      (team \ "metadata" \ "created_by")
        .as[String] mustBe "remote_catalog=cat-file"
    }

    "never adopt an entity managed by another catalog" in {
      val other = aTeam("team-other", "Owned elsewhere")
        .copy(metadata = Map("created_by" -> "remote_catalog=cat-other"))
      val path = writeFile(
        Json.stringify(teamDoc(aTeam("team-other", "From the catalog")))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", path).copy(adoptExisting = true)),
        teams = Seq(defaultAdminTeam, other),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy).exists(
        _.contains("already exists and is not managed by this catalog")
      ) mustBe true

      (getTeam("team-other").json \ "name").as[String] mustBe "Owned elsewhere"
    }

    "reject documents without _tenant or with another tenant, and apply nothing" in {
      val path = writeFile(
        Json.stringify(
          JsArray(
            Seq(
              teamDoc(aTeam("team-no-tenant", "No tenant")) - "_tenant",
              teamDoc(aTeam("team-other", "Other")) ++ Json
                .obj("_tenant" -> "another-tenant")
            )
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq(
        "Missing required field '_tenant'",
        s"_tenant 'another-tenant' is not the catalog tenant '${tenant.id.value}'"
      )

      val erroredIds = (deploy.json \ "errors")
        .as[Seq[JsObject]]
        .map(error => (error \ "entity" \ "id").as[String])

      erroredIds mustBe Seq("team-no-tenant", "team-other")

      getTeam("team-no-tenant").status mustBe 404
      getTeam("team-other").status mustBe 404
    }

    "reject a new usage plan whose name is not an environment of the tenant, and apply nothing" in {
      val devPlan = defaultApi.plans.head.copy(
        id = UsagePlanId("plan-dev"),
        customName = envModeDev
      )
      val stagingPlan = defaultApi.plans.head.copy(
        id = UsagePlanId("plan-staging"),
        customName = "staging"
      )
      val path = writeFile(
        Json.stringify(JsArray(Seq(planDoc(devPlan), planDoc(stagingPlan))))
      )
      setupEnvBlocking(
        tenants = Seq(tenantEnvMode),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq("Conflict with Plan custom name")

      val erroredIds = (deploy.json \ "errors")
        .as[Seq[JsObject]]
        .map(error => (error \ "entity" \ "id").as[String])

      erroredIds mustBe Seq(stagingPlan.id.value)

      getPlan(devPlan.id.value).status mustBe 404
      getPlan(stagingPlan.id.value).status mustBe 404
    }

    "reject in dry-run a usage plan renamed to a name that is not an environment of the tenant" in {
      val plan = defaultApi.plans.head.copy(
        id = UsagePlanId("plan-dev"),
        customName = envModeDev,
        metadata = catalogTag
      )
      val path =
        writeFile(Json.stringify(planDoc(plan.copy(customName = "staging"))))
      setupEnvBlocking(
        tenants = Seq(tenantEnvMode),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        usagePlans = Seq(plan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val test = deployCall("cat-file", "_test")
      test.status mustBe 400
      errorMessages(test) mustBe Seq("Conflict with Plan custom name")
    }

    "keep the document metadata next to created_by" in {
      val team =
        aTeam("team-meta", "Meta").copy(metadata = Map("owner" -> "ops"))
      val path = writeFile(Json.stringify(teamDoc(team)))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      deployCall("cat-file", "_deploy").status mustBe 200

      val metadata = (getTeam("team-meta").json \ "metadata").as[JsObject]
      (metadata \ "owner").as[String] mustBe "ops"
      (metadata \ "created_by").as[String] mustBe "remote_catalog=cat-file"
    }

    "keep the text metadata and the catalog tag when a metadata value is not text" in {
      val doc = teamDoc(aTeam("team-meta", "Meta")) ++ Json.obj(
        "metadata" -> Json.obj("owner" -> "ops", "priority" -> 1)
      )
      val path = writeFile(Json.stringify(doc))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      deployCall("cat-file", "_deploy").status mustBe 200

      val metadata = (getTeam("team-meta").json \ "metadata").as[JsObject]
      (metadata \ "owner").as[String] mustBe "ops"
      (metadata \ "created_by").as[String] mustBe "remote_catalog=cat-file"
      (metadata \ "priority").toOption mustBe None
    }

    "fail without deleting anything when the run would delete more than maxDeletionPercent" in {
      val teams = (1 to 5).map(i => aTeam(s"team-$i", s"Team $i"))
      val path = writeFile(Json.stringify(JsArray(teams.map(teamDoc))))
      val catalog = fileCatalog("cat-file", path)
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(catalog),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      deployCall("cat-file", "_deploy").status mustBe 200
      rewriteFile(path, Json.stringify(JsArray(teams.take(3).map(teamDoc))))

      val blocked = deployCall("cat-file", "_deploy")
      blocked.status mustBe 400
      errorMessages(blocked) mustBe Seq(
        "2 of 5 managed entities would be deleted (40% > 30%): fix the source or raise maxDeletionPercent (-1 for no limit)"
      )
      teams.foreach(team => getTeam(team.id.value).status mustBe 200)

      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(catalog.copy(maxDeletionPercent = -1)),
        teams = Seq(defaultAdminTeam) ++ teams.map(
          _.copy(metadata = catalogTag)
        ),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val unlimited = deployCall("cat-file", "_deploy")
      unlimited.status mustBe 200
      (kindResult(unlimited, "team") \ "deleted").as[Int] mustBe 2
      getTeam("team-4").status mustBe 404
      getTeam("team-5").status mustBe 404
    }

    "refuse a pre_command when the instance does not allow it" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      val withPreCommand = fileCatalog("cat-file", path).copy(source =
        RemoteCatalogSource(
          kind = "file",
          config =
            Json.obj("path" -> path, "pre_command" -> Json.arr("echo", "hi"))
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(withPreCommand),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq(
        "pre_command is disabled on this instance, an instance administrator can enable it with DAIKOKU_REMOTE_CATALOG_ALLOW_PRE_COMMAND=true"
      )
      getTeam("team-weather").status mustBe 404
    }

    "refuse to save a catalog whose pre_command the instance does not allow" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      val withPreCommand = fileCatalog("cat-file", path).copy(source =
        RemoteCatalogSource(
          kind = "file",
          config =
            Json.obj("path" -> path, "pre_command" -> Json.arr("echo", "hi"))
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/admin-api/remote-catalogs",
        method = "POST",
        headers = getAdminApiHeader(adminApiKeyring),
        body = withPreCommand.asJson.some
      )(using tenant)

      resp.status mustBe 400
      (resp.json \ "error").as[String] mustBe
        "pre_command is disabled on this instance, an instance administrator can enable it with DAIKOKU_REMOTE_CATALOG_ALLOW_PRE_COMMAND=true"
      httpJsonCallWithoutSessionBlocking(
        path = "/admin-api/remote-catalogs/cat-file",
        method = "GET",
        headers = getAdminApiHeader(adminApiKeyring)
      )(using tenant).status mustBe 404
    }

    "delete the managed entities of a kind removed entirely from the source" in {
      val page = defaultCmsPage.copy(id = CmsPageId("page-catalog"))
      val path = writeFile(
        Json.stringify(
          JsArray(Seq(teamDoc(aTeam("team-a", "A")), cmsPageDoc(page)))
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      (kindResult(deployCall("cat-file", "_deploy"), "cms-page") \ "created")
        .as[Int] mustBe 1
      getCmsPage("page-catalog").status mustBe 200

      rewriteFile(path, Json.stringify(teamDoc(aTeam("team-a", "A"))))

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (kindResult(deploy, "cms-page") \ "deleted").as[Int] mustBe 1
      getCmsPage("page-catalog").status mustBe 404
      getTeam("team-a").status mustBe 200
    }

    "delete an api and its plan removed together from the source" in {
      val (api, plan) = apiWithOnePlan("removed-together")
      val managedApi = api.copy(metadata = catalogTag)
      val managedPlan = plan.copy(metadata = catalogTag)
      val path = writeFile(Json.stringify(teamDoc(aTeam("team-a", "A"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        apis = Seq(managedApi),
        usagePlans = Seq(managedPlan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (kindResult(deploy, "api") \ "deleted").as[Int] mustBe 1
      (deploy.json \ "status").as[String] mustBe "completed"

      getApi(api.id.value).status mustBe 404
      getPlan(plan.id.value).status mustBe 404
      getTeam("team-a").status mustBe 200
    }

    "create a keyring with the secrets of the catalog" in {
      val path = writeFile(
        Json.stringify(keyringDoc("keyring-cat", "From the catalog"))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (kindResult(deploy, "keyring") \ "created").as[Int] mustBe 1

      val keyring = getKeyring("keyring-cat").json
      (keyring \ "apiKey" \ "clientSecret").as[String] mustBe "secret-1"
      (keyring \ "integrationToken").as[String] mustBe "keyring-cat-token"
      (keyring \ "metadata" \ "created_by")
        .as[String] mustBe "remote_catalog=cat-file"
    }

    "refuse a keyring without its secrets" in {
      val keyring =
        keyringDoc("keyring-cat", "No secrets") - "apiKey" - "integrationToken"
      val path = writeFile(Json.stringify(keyring))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400

      val messages = (deploy.json \ "errors")
        .as[Seq[JsObject]]
        .map(error => (error \ "message").as[String])

      messages.mkString must include("'apiKey' is undefined")
      getKeyring("keyring-cat").status mustBe 404
    }

    "replace the keyring secrets with those of the catalog" in {
      val path = writeFile(Json.stringify(keyringDoc("keyring-cat", "Before")))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      deployCall("cat-file", "_deploy").status mustBe 200

      val rotated =
        keyringDoc("keyring-cat", "After", clientSecret = "secret-2")

      rewriteFile(path, Json.stringify(rotated))

      (kindResult(deployCall("cat-file", "_deploy"), "keyring") \ "updated")
        .as[Int] mustBe 1
      val keyring = getKeyring("keyring-cat").json
      (keyring \ "customName").as[String] mustBe "After"
      (keyring \ "apiKey" \ "clientSecret").as[String] mustBe "secret-2"
    }

    "resolve a keyring created by the same run, in dry-run" in {
      val (api, plan) = apiWithOnePlan("with-keyring")
      val subscription = adminApiSubscription.copy(
        id = ApiSubscriptionId("sub-catalog"),
        api = api.id,
        plan = plan.id,
        keyring = KeyringId("keyring-cat")
      )
      val path = writeFile(
        Json.stringify(
          JsArray(
            Seq(
              apiDoc(api),
              planDoc(plan),
              keyringDoc("keyring-cat", "From the catalog"),
              subscription.asJson.as[JsObject] ++
                Json.obj("kind" -> "api-subscription")
            )
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val test = deployCall("cat-file", "_test")
      test.status mustBe 200
      idsOf(test.json, "created") must contain allOf (
        "keyring-cat",
        "sub-catalog"
      )
      getKeyring("keyring-cat").status mustBe 404
    }

    "add a team member declared by email, whatever its case" in {
      val path = teamWithMembersFile(
        "team-weather",
        memberByEmail(userAdmin.email.toUpperCase),
        Json.obj("userId" -> user.id.value, "teamPermission" -> "User")
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin, user),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      withClue(deploy.body) {
        deploy.status mustBe 200
      }
      memberIds("team-weather") must contain theSameElementsAs Seq(
        userAdmin.id.value,
        user.id.value
      )

      val second = kindResult(deployCall("cat-file", "_deploy"), "team")
      (second \ "updated").as[Int] mustBe 0
    }

    "accept the email of the subscriber as the by of a subscription, in dry-run" in {
      val (api, plan) = apiWithOnePlan("by-email")
      val subscription = adminApiSubscription.copy(
        id = ApiSubscriptionId("sub-by-email"),
        api = api.id,
        plan = plan.id,
        keyring = KeyringId("keyring-cat")
      )
      val path = writeFile(
        Json.stringify(
          JsArray(
            Seq(
              apiDoc(api),
              planDoc(plan),
              keyringDoc("keyring-cat", "From the catalog"),
              subscription.asJson.as[JsObject] ++
                Json.obj("kind" -> "api-subscription", "by" -> userAdmin.email)
            )
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin, userAdmin),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val test = deployCall("cat-file", "_test")
      withClue(test.body) {
        test.status mustBe 200
      }
      idsOf(test.json, "created") must contain("sub-by-email")
    }

    "create the user of a team member whose email belongs to nobody" in {
      val path = teamWithMembersFile(
        "team-weather",
        Json.obj("email" -> "Nobody@acme.io", "teamPermission" -> "ApiEditor")
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      withClue(deploy.body) {
        deploy.status mustBe 200
      }
      createdUserEmails(deploy) mustBe Seq("Nobody@acme.io")

      val created = userByEmail("nobody@acme.io").value
      created.name mustBe "Nobody@acme.io"
      created.password mustBe None
      created.metadata mustBe catalogTag
      memberPermissions("team-weather") mustBe Map(
        created.id.value -> "ApiEditor"
      )

      val second = deployCall("cat-file", "_deploy")
      createdUserEmails(second) mustBe empty
      (kindResult(second, "team") \ "updated").as[Int] mustBe 0
    }

    "list the user of an unknown email in dry-run, without creating it" in {
      val path =
        teamWithMembersFile("team-weather", memberByEmail("nobody@acme.io"))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val test = deployCall("cat-file", "_test")
      withClue(test.body) {
        test.status mustBe 200
      }
      createdUserEmails(test) mustBe Seq("nobody@acme.io")
      userByEmail("nobody@acme.io") mustBe None
      getTeam("team-weather").status mustBe 404
    }

    "reject a team member whose email is unknown and not an address" in {
      val path = teamWithMembersFile("team-weather", memberByEmail("nobody"))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) must contain("User nobody not found")
      getTeam("team-weather").status mustBe 404
    }

    "reject a team member whose email belongs to several users" in {
      val twin = userAdmin.copy(id = UserId("user-twin"))
      val path =
        teamWithMembersFile("team-weather", memberByEmail(userAdmin.email))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin, twin),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) must contain(
        s"Several users have the email ${userAdmin.email}"
      )
    }

    "reject a personal team of two members, creating no user" in {
      val team = personalTeamDoc(
        "team-pair",
        memberByEmail(userAdmin.email),
        memberByEmail("nobody@acme.io")
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", writeFile(Json.stringify(team)))),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq("A personal team has a single member.")
      getTeam("team-pair").status mustBe 404
      userByEmail("nobody@acme.io") mustBe None
    }

    "reject a personal team for a member who already has another one" in {
      val existing = aTeam("team-bobby", "Personal").copy(
        `type` = TeamType.Personal,
        users = Set(UserWithPermission(userAdmin.id, TeamPermission.Administrator))
      )
      val team =
        personalTeamDoc("team-bobby-catalog", memberByEmail(userAdmin.email))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", writeFile(Json.stringify(team)))),
        teams = Seq(defaultAdminTeam, existing),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq(
        s"User ${userAdmin.email} already has the personal team 'team-bobby'."
      )
      getTeam("team-bobby-catalog").status mustBe 404
    }

    "reject a second personal team declared for the same member" in {
      val teams = Json.arr(
        personalTeamDoc("team-first", memberByEmail(userAdmin.email)),
        personalTeamDoc("team-second", memberByEmail(userAdmin.email))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs =
          Seq(fileCatalog("cat-file", writeFile(Json.stringify(teams)))),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      errorMessages(deploy) mustBe Seq(
        s"User ${userAdmin.email} already has the personal team 'team-first'."
      )
      getTeam("team-first").status mustBe 404
    }

    "adopt the personal team a member already has under the same id" in {
      val existing = aTeam("team-bobby", "Personal").copy(
        `type` = TeamType.Personal,
        users = Set(UserWithPermission(userAdmin.id, TeamPermission.Administrator))
      )
      val team = personalTeamDoc("team-bobby", memberByEmail(userAdmin.email))
      val catalog = fileCatalog("cat-file", writeFile(Json.stringify(team)))
        .copy(adoptExisting = true)
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(userAdmin),
        remoteCatalogs = Seq(catalog),
        teams = Seq(defaultAdminTeam, existing),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      withClue(deploy.body) {
        deploy.status mustBe 200
      }
      memberIds("team-bobby") mustBe Seq(userAdmin.id.value)
    }

    "not write anything in dry-run (_test)" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val test = deployCall("cat-file", "_test")
      test.status mustBe 200
      idsOf(test.json, "created") mustBe Seq("team-weather")
      getTeam("team-weather").status mustBe 404
    }

    "report the changes of an updated entity, and keep them out of the history" in {
      val team = aTeam("team-weather", "Weather").copy(metadata = catalogTag)
      val path = writeFile(
        Json.stringify(teamDoc(team.copy(description = "Forecasts")))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam, team),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      val expected = Json.arr(
        Json.obj(
          "op" -> "replace",
          "path" -> "/description",
          "value" -> "Forecasts",
          "old" -> ""
        )
      )

      val test = deployCall("cat-file", "_test")
      test.status mustBe 200
      (test.json \ "updated" \ 0 \ "changes").as[JsArray] mustBe expected

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      (deploy.json \ "updated" \ 0 \ "changes").as[JsArray] mustBe expected

      val saved = Await.result(
        daikokuComponents.env.dataStore.remoteCatalogRunRepo
          .findByCatalog(tenant.id, RemoteCatalogId("cat-file")),
        10.seconds
      )
      saved.flatMap(_.updated).map(_.changes) mustBe Seq(None)
    }

    "undeploy managed entities" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      deployCall("cat-file", "_deploy").status mustBe 200
      getTeam("team-weather").status mustBe 200

      deployCall("cat-file", "_undeploy").status mustBe 200
      getTeam("team-weather").status mustBe 404
    }

    "detach the deployed entities when the catalog is deleted" in {
      val team = aTeam("team-weather", "Weather")
        .copy(metadata = Map("owner" -> "weather"))
      val path = writeFile(Json.stringify(teamDoc(team)))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      deployCall("cat-file", "_deploy").status mustBe 200

      httpJsonCallWithoutSessionBlocking(
        path = "/admin-api/remote-catalogs/cat-file",
        method = "DELETE",
        headers = getAdminApiHeader(adminApiKeyring)
      )(using tenant).status mustBe 200

      val metadata = (getTeam("team-weather").json \ "metadata").as[JsObject]
      metadata.keys must not contain "created_by"
      (metadata \ "owner").as[String] mustBe "weather"
    }

    "preserve runtime fields (stars/issues/posts/issuesTags/testing) on API update" in {
      val withPlans = defaultApi
      val baseApi = withPlans.api.copy(
        team = defaultAdminTeam.id,
        metadata = Map("created_by" -> "remote_catalog=cat-api"),
        stars = 5,
        issues = Seq(ApiIssueId("issue-1")),
        posts = Seq(ApiPostId("post-1")),
        issuesTags = Set(ApiIssueTag(ApiIssueTagId("tag-1"), "bug", "#ff0000")),
        testing = Some(
          Testing(
            enabled = true,
            username = Some("testing-client-id"),
            password = Some("testing-client-secret")
          )
        )
      )

      // what the catalog serves: same API (matched by _id) but with social fields blanked + one non-social field changed
      val incoming = baseApi
        .copy(
          name = "Renamed by catalog",
          stars = 0,
          issues = Seq.empty,
          posts = Seq.empty,
          issuesTags = Set.empty,
          testing = None
        )
        .asJson
        .as[JsObject] ++ Json.obj("kind" -> "api")

      val path = writeFile(Json.stringify(incoming))
      val catalog = RemoteCatalog(
        id = RemoteCatalogId("cat-api"),
        tenant = tenant.id,
        name = "api catalog",
        source =
          RemoteCatalogSource(kind = "file", config = Json.obj("path" -> path)),
        scheduling = RemoteCatalogScheduling(),
        allowedKinds = Set("api")
      )

      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(catalog),
        teams = Seq(defaultAdminTeam),
        apis = Seq(baseApi),
        usagePlans = withPlans.plans,
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-api", "_deploy")
      deploy.status mustBe 200
      // a non-social field changed, so this must count as an update, not "unchanged"
      (kindResult(deploy, "api") \ "updated").as[Int] mustBe 1

      val get = getApi(baseApi.id.value)
      get.status mustBe 200
      (get.json \ "name")
        .as[String] mustBe "Renamed by catalog" // full-replace applies to unprotected fields
      (get.json \ "stars").as[Int] mustBe 5 // social fields preserved
      (get.json \ "issues").as[Seq[String]] mustBe Seq("issue-1")
      (get.json \ "posts").as[Seq[String]] mustBe Seq("post-1")
      (get.json \ "issuesTags").as[JsArray].value.size mustBe 1
      (get.json \ "testing" \ "username").as[String] mustBe "testing-client-id"
    }

    "preserve the testing of a usage plan on update" in {
      val plan = defaultApi.plans.head.copy(
        id = UsagePlanId("plan-tested"),
        testing = Some(
          Testing(
            enabled = true,
            username = Some("testing-client-id"),
            password = Some("testing-client-secret")
          )
        ),
        metadata = catalogTag
      )
      val incoming = plan.copy(
        customName = "Renamed by catalog",
        testing = None
      )
      val path = writeFile(Json.stringify(planDoc(incoming)))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(multiKindCatalog(path)),
        teams = Seq(defaultAdminTeam),
        usagePlans = Seq(plan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 200
      idsOf(deploy.json, "updated") mustBe Seq(plan.id.value)

      val saved = getPlan(plan.id.value).json
      (saved \ "customName").as[String] mustBe "Renamed by catalog"
      (saved \ "testing" \ "username").as[String] mustBe "testing-client-id"
    }
  }

  "Remote catalog export" should {
    "export the tenant without its admin API, so that a catalog adopting it validates the files" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin, userAdmin, userApiEditor, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(adminApi, defaultApi.api),
        usagePlans = adminApiPlan +: defaultApi.plans,
        subscriptions = Seq(adminApiSubscription, consumerSubscription),
        keyrings = Seq(adminApiKeyring, consumerKeyring),
        remoteCatalogs =
          Seq(multiKindCatalog("unused").copy(adoptExisting = true))
      )

      val files = exportFiles(all = false)
      val ownerFolder = s"teams/${teamOwner.humanReadableId}"
      val consumerFolder = s"teams/${teamConsumer.humanReadableId}"
      files.keys must contain allOf (
        s"team/${defaultAdminTeam.id.value}.yaml",
        s"$ownerFolder/usage-plan/${defaultApi.plans.head.id.value}.yaml",
        s"$ownerFolder/api/${defaultApi.api.id.value}.yaml",
        s"$consumerFolder/keyring/${consumerKeyring.id.value}.yaml",
        s"$consumerFolder/api-subscription/${consumerSubscription.id.value}.yaml"
      )
      files.keys must contain noneOf (
        s"usage-plan/${adminApiPlan.id.value}.yaml",
        s"api/${adminApi.id.value}.yaml",
        s"keyring/${adminApiKeyring.id.value}.yaml",
        s"api-subscription/${adminApiSubscription.id.value}.yaml"
      )
      files(s"$consumerFolder/keyring/${consumerKeyring.id.value}.yaml") must include(
        consumerKeyring.apiKey.clientSecret
      )

      val validated = validateFiles("cat-file", files)
      withClue(validated.body) {
        validated.status mustBe 200
      }
      (validated.json \ "status").as[String] mustBe "completed"
    }

    "export the tenant in team folders that a catalog named after the teams validates" in {
      val byTeamCatalog = multiKindCatalog("unused").copy(
        id = RemoteCatalogId("cat-teams"),
        source = RemoteCatalogSource(
          kind = "github",
          config = Json.obj("repo" -> "acme/catalog")
        ),
        adoptExisting = true,
        folderPerTeam = true,
        teamFoldersBySlug = true
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin, userAdmin, userApiEditor, user),
        teams = Seq(defaultAdminTeam, teamOwner, teamConsumer),
        apis = Seq(adminApi, defaultApi.api),
        usagePlans = adminApiPlan +: defaultApi.plans,
        subscriptions = Seq(adminApiSubscription, consumerSubscription),
        keyrings = Seq(adminApiKeyring, consumerKeyring),
        remoteCatalogs = Seq(byTeamCatalog)
      )

      val validated = validateFiles("cat-teams", exportFiles(all = false))
      withClue(validated.body) {
        validated.status mustBe 200
      }
      (validated.json \ "status").as[String] mustBe "completed"
    }

    "leave out the entities already managed by a catalog unless all is set" in {
      val managed = aTeam("team-managed", "Managed").copy(metadata = catalogTag)
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam, managed),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )

      val managedFile =
        s"teams/${managed.humanReadableId}/team/team-managed.yaml"

      exportFiles(all = false).keys must not contain managedFile
      exportFiles(all = true).keys must contain(managedFile)
    }

    "export one entity alone as a single YAML document" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        apis = Seq(adminApi),
        usagePlans = Seq(adminApiPlan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val resp =
        exportCall(session, s"kind=api&id=${adminApi.id.value}&format=yaml")

      resp.status mustBe 200
      resp.header("Content-Disposition").value must include(
        s"${adminApi.id.value}.yaml"
      )
      yamlDocuments(resp) mustBe Seq("api" -> adminApi.id.value)
    }

    "export an api with its plans and its subscriptions" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        apis = Seq(adminApi),
        usagePlans = Seq(adminApiPlan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val resp = exportCall(
        session,
        s"kind=api&id=${adminApi.id.value}&children=true&format=zip"
      )

      resp.status mustBe 200
      unzip(resp).keySet mustBe Set(
        s"api/${adminApi.id.value}.yaml",
        s"usage-plan/${adminApiPlan.id.value}.yaml",
        s"api-subscription/${adminApiSubscription.id.value}.yaml"
      )
    }

    "export a team with its children, which a catalog adopting them validates" in {
      val otherTeam = aTeam("team-other", "Other")
      val other = generateApi("other", tenant.id, otherTeam.id, Seq.empty)
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam, otherTeam),
        apis = Seq(adminApi, other.api),
        usagePlans = adminApiPlan +: other.plans,
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring),
        remoteCatalogs =
          Seq(multiKindCatalog("unused").copy(adoptExisting = true))
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val files = unzip(
        exportCall(
          session,
          s"kind=team&id=${defaultAdminTeam.id.value}&children=true&format=zip"
        )
      )

      files.keySet mustBe Set(
        s"team/${defaultAdminTeam.id.value}.yaml",
        s"usage-plan/${adminApiPlan.id.value}.yaml",
        s"api/${adminApi.id.value}.yaml",
        s"keyring/${adminApiKeyring.id.value}.yaml",
        s"api-subscription/${adminApiSubscription.id.value}.yaml"
      )

      val validated = validateFiles("cat-file", files)
      withClue(validated.body) {
        validated.status mustBe 200
      }
    }

    "export an Organization team with its children in its team folder" in {
      val otherTeam = aTeam("team-other", "Other")
      val other = generateApi("other", tenant.id, otherTeam.id, Seq.empty)
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam, otherTeam),
        apis = Seq(other.api),
        usagePlans = other.plans,
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val files = unzip(
        exportCall(
          session,
          s"kind=team&id=${otherTeam.id.value}&children=true&format=zip"
        )
      )

      val folder = s"teams/${otherTeam.humanReadableId}"
      files.keySet mustBe (Set(
        s"$folder/team/${otherTeam.id.value}.yaml",
        s"$folder/api/${other.api.id.value}.yaml"
      ) ++ other.plans.map(plan => s"$folder/usage-plan/${plan.id.value}.yaml"))
    }

    "export a keyring with its subscriptions in one YAML file, with its secrets" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        apis = Seq(adminApi),
        usagePlans = Seq(adminApiPlan),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val resp = exportCall(
        session,
        s"kind=keyring&id=${adminApiKeyring.id.value}&children=true&format=yaml"
      )

      yamlDocuments(resp) mustBe Seq(
        "keyring" -> adminApiKeyring.id.value,
        "api-subscription" -> adminApiSubscription.id.value
      )
      resp.body[String] must include(adminApiKeyring.apiKey.clientSecret)
      resp.body[String] must include(adminApiKeyring.integrationToken)
    }

    "export the members of a team and the subscriber of a subscription by email" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin, userAdmin),
        teams = Seq(defaultAdminTeam, teamConsumer),
        subscriptions = Seq(adminApiSubscription, consumerSubscription),
        keyrings = Seq(adminApiKeyring, consumerKeyring)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val resp = exportCall(
        session,
        s"kind=team&id=${teamConsumer.id.value}&children=true&format=yaml"
      )
      val exported =
        RemoteContentParser.parseRawContent(resp.body, "export").toOption.value
      val members = (exported.find(_.kind == "team").value.content \ "users")
        .as[Seq[JsObject]]
      val subscription =
        exported.find(_.kind == "api-subscription").value.content

      members.flatMap(m => (m \ "email").asOpt[String]) mustBe Seq(
        userAdmin.email
      )
      // the users without an account keep their id
      members.flatMap(m => (m \ "userId").asOpt[String]) must
        contain theSameElementsAs Seq(
          userApiEditor.id.value,
          user.id.value
        )
      (subscription \ "by").as[String] mustBe userAdmin.email
    }

    "export the 2000 subscriptions of an api" in {
      val subscriptions = (1 to 2000).map(i =>
        adminApiSubscription.copy(id = ApiSubscriptionId(s"sub-$i"))
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        apis = Seq(adminApi),
        usagePlans = Seq(adminApiPlan),
        subscriptions = subscriptions,
        keyrings = Seq(adminApiKeyring)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      val resp = exportCall(
        session,
        s"kind=api&id=${adminApi.id.value}&children=true&format=yaml"
      )

      yamlDocuments(resp).count(_._1 == "api-subscription") mustBe 2000
    }
  }

  "Resource loader" should {
    "check the documents without writing anything" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)
      val files = Map(
        "team.yaml" -> Json.stringify(teamDoc(aTeam("team-weather", "Weather")))
      )

      val resp = loadCall(session, files, dryRun = true)

      resp.status mustBe 200
      idsOf(resp.json, "created") mustBe Seq("team-weather")
      loadTeam("team-weather") mustBe None
    }

    "create the documents without any catalog tag" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)
      val files = Map(
        "team.yaml" -> Json.stringify(teamDoc(aTeam("team-weather", "Weather")))
      )

      val resp = loadCall(session, files, dryRun = false)

      resp.status mustBe 200
      loadTeam("team-weather").value.metadata.get("created_by") mustBe None
    }

    "refuse a document whose id already exists" in {
      val existing = aTeam("team-weather", "Weather")
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam, existing)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)
      val files = Map(
        "team.yaml" -> Json.stringify(teamDoc(existing.copy(name = "Renamed")))
      )

      val resp = loadCall(session, files, dryRun = false)

      resp.status mustBe 400
      loadTeam("team-weather").value.name mustBe "Weather"
    }

    "refuse an entity managed by a catalog" in {
      val managed = aTeam("team-managed", "Managed").copy(metadata = catalogTag)
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam, managed)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)
      val files = Map(
        "team.yaml" -> Json.stringify(teamDoc(managed.copy(name = "Renamed")))
      )

      val resp = loadCall(session, files, dryRun = false)

      resp.status mustBe 400
      loadTeam("team-managed").value.name mustBe "Managed"
    }

    "create nothing when one document is invalid" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam)
      )
      val session = loginWithBlocking(tenantAdmin, tenant)
      val files = Map(
        "a.yaml" -> Json.stringify(teamDoc(aTeam("team-a", "A"))),
        "b.yaml" -> Json.stringify(teamDoc(aTeam("team-b", "B")) - "_tenant")
      )

      val resp = loadCall(session, files, dryRun = false)

      resp.status mustBe 400
      loadTeam("team-a") mustBe None
    }

    "be refused to a user who is not a tenant admin" in {
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin, user),
        teams = Seq(defaultAdminTeam)
      )
      val session = loginWithBlocking(user, tenant)
      val files = Map(
        "team.yaml" -> Json.stringify(teamDoc(aTeam("team-weather", "Weather")))
      )

      loadCall(session, files, dryRun = true).status mustBe 403
    }
  }

  "Remote catalog run history" should {
    "record a completed run with the kind, id and name of each created entity" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      deployCall("cat-file", "_deploy").status mustBe 200

      val runs = historyCall(session, "cat-file").json.as[Seq[JsObject]]
      runs.size mustBe 1
      (runs.head \ "status").as[String] mustBe "completed"
      (runs.head \ "created").as[Seq[JsObject]] mustBe Seq(
        Json.obj("kind" -> "team", "id" -> "team-weather", "name" -> "Weather")
      )
      (runs.head \ "errors").as[Seq[JsObject]] mustBe empty
    }

    "name a deleted entity from the database" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(
          defaultAdminTeam,
          aTeam("team-gone", "Gone").copy(metadata = catalogTag)
        ),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )

      val deploy = deployCall("cat-file", "_deploy")

      deploy.status mustBe 200
      (deploy.json \ "deleted").as[Seq[JsObject]] mustBe Seq(
        Json.obj("kind" -> "team", "id" -> "team-gone", "name" -> "Gone")
      )
    }

    "record a failed run with the file and the message of the error" in {
      val withoutId = teamDoc(aTeam("team-weather", "Weather")) - "_id"
      val path = writeFile(Json.stringify(withoutId))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      deployCall("cat-file", "_deploy").status mustBe 400

      val runs = historyCall(session, "cat-file").json.as[Seq[JsObject]]
      runs.size mustBe 1
      (runs.head \ "status").as[String] mustBe "failed"
      idsOf(runs.head, "created") mustBe empty

      val errors = (runs.head \ "errors").as[Seq[JsObject]]

      errors.size mustBe 1
      (errors.head \ "source").as[String] must include(path)
      (errors.head \ "message").as[String] mustBe "Missing required field '_id'"
      (errors.head \ "entity").as[JsValue] mustBe JsNull
    }

    "keep only the 20 most recent runs, newest first" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        users = Seq(tenantAdmin),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )
      val session = loginWithBlocking(tenantAdmin, tenant)

      deployCall("cat-file", "_deploy").status mustBe 200
      val firstRunId =
        (historyCall(session, "cat-file").json.as[Seq[JsObject]].head \ "_id")
          .as[String]

      (1 to 20).foreach(_ =>
        deployCall("cat-file", "_deploy").status mustBe 200
      )

      val runs = historyCall(session, "cat-file").json.as[Seq[JsObject]]
      val ids = runs.map(run => (run \ "_id").as[String])
      val dates = runs.map(run => (run \ "at").as[Long])
      runs.size mustBe 20
      ids must not contain firstRunId
      dates mustBe dates.sorted.reverse
    }
  }

  "RemoteCatalogJob (scheduler path)" should {

    "sync an enabled file catalog and tag entities with created_by" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )

      outcomeName(runNow(tenant)) mustBe "completed"

      val team = loadTeam("team-weather").value
      team.metadata.get("created_by") mustBe Some("remote_catalog=cat-file")
      reload().value.status mustBe JobStatus.Completed
    }

    "skip without any DB write when no catalog is enabled" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      val disabled = fileCatalog("cat-file", path)
        .copy(scheduling = RemoteCatalogScheduling(enabled = false))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(disabled)
      )

      outcomeName(runNow(tenant)) mustBe "skipped"
      // skipReason fires before the claim: not even a JobInformation row is written
      reload() mustBe None
      loadTeam("team-weather") mustBe None
    }

    "treat the source as the truth across runs: orphans are deleted" in {
      val path = writeFile(
        Json.stringify(
          JsArray(
            Seq(teamDoc(aTeam("team-a", "A")), teamDoc(aTeam("team-b", "B")))
          )
        )
      )
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )

      outcomeName(runNow(tenant)) mustBe "completed"
      loadTeam("team-a") mustBe defined
      loadTeam("team-b") mustBe defined

      rewriteFile(path, Json.stringify(teamDoc(aTeam("team-a", "A"))))

      outcomeName(runNow(tenant)) mustBe "completed"
      loadTeam("team-a") mustBe defined
      loadTeam("team-b") mustBe None
    }

    "be idempotent: a second run on an unchanged source leaves the DB as is" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )

      outcomeName(runNow(tenant)) mustBe "completed"
      val afterFirstRun = loadTeam("team-weather").value.asJson

      outcomeName(runNow(tenant)) mustBe "completed"
      loadTeam("team-weather").value.asJson mustBe afterFirstRun
    }

    "report a partial completion when one catalog fails but still sync the others" in {
      val okPath = writeFile(Json.stringify(teamDoc(aTeam("team-ok", "Ok"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(
          fileCatalog("cat-ok", okPath),
          fileCatalog("cat-bad", "/nonexistent/daikoku-catalog.json")
        )
      )

      runNow(tenant) match {
        case JobOutcome.PartiallyCompleted(r) =>
          r.failures.map(_.itemId) mustBe Seq("cat-bad")
        case other => fail(s"expected PartiallyCompleted, got $other")
      }
      loadTeam("team-ok") mustBe defined
      reload().value.status mustBe JobStatus.PartiallyCompleted
    }

    "run on manual trigger (POST /api/jobs/remote-catalog/_sync) with a valid key" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/api/jobs/remote-catalog/_sync?key=secret",
        method = "POST",
        body = Json.obj().some
      )(using tenant)

      resp.status mustBe 200
      (resp.json \ "done").as[Boolean] mustBe true
      loadTeam("team-weather") mustBe defined
      reload().value.status mustBe JobStatus.Completed
    }

    "reject a manual trigger with a wrong key" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )

      val resp = httpJsonCallWithoutSessionBlocking(
        path = "/api/jobs/remote-catalog/_sync?key=sec",
        method = "POST",
        body = Json.obj().some
      )(using tenant)

      resp.status mustBe 401
      loadTeam("team-weather") mustBe None
      reload() mustBe None
    }

    "skip when another instance holds a valid lock" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        teams = Seq(defaultAdminTeam),
        remoteCatalogs = Seq(fileCatalog("cat-file", path))
      )
      seedRunningJob()

      outcomeName(runNow(tenant)) mustBe "skipped"
      loadTeam("team-weather") mustBe None
    }

    "refuse a manual deploy while another instance holds the lock" in {
      val path =
        writeFile(Json.stringify(teamDoc(aTeam("team-weather", "Weather"))))
      setupEnvBlocking(
        tenants = Seq(tenant),
        remoteCatalogs = Seq(fileCatalog("cat-file", path)),
        teams = Seq(defaultAdminTeam),
        subscriptions = Seq(adminApiSubscription),
        keyrings = Seq(adminApiKeyring)
      )
      seedRunningJob()

      val deploy = deployCall("cat-file", "_deploy")
      deploy.status mustBe 400
      (deploy.json \ "error")
        .as[String] mustBe "Remote catalogs are busy: already running"
      loadTeam("team-weather") mustBe None
    }
  }
}
