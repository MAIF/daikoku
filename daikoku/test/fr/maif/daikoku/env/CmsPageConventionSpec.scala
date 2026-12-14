package fr.maif.daikoku.env

import fr.maif.daikoku.domain.*
import fr.maif.daikoku.services.CmsPage
import fr.maif.daikoku.testUtils.DaikokuSpecHelper
import org.scalatest.concurrent.IntegrationPatience
import org.scalatestplus.play.PlaySpec
import play.api.libs.json.{JsBoolean, JsObject, JsString, Json}

import scala.concurrent.Await
import scala.concurrent.duration.*

class CmsPageConventionSpec
    extends PlaySpec
    with DaikokuSpecHelper
    with IntegrationPatience {

  private def page(
      id: String,
      path: String,
      visible: Boolean = true
  ): CmsPage =
    defaultCmsPage.copy(
      id = CmsPageId(id),
      path = Some(path),
      visible = visible,
      exact = true
    )

  private def legacyTenant(homePageVisible: Boolean)(
      settings: (String, String)*
  ): JsObject = {
    val pageSettings = settings.map { case (key, pageId) =>
      key -> JsString(pageId)
    }

    val legacyStyle = JsObject(pageSettings) +
      ("homePageVisible" -> JsBoolean(homePageVisible))

    tenant.asJson.as[JsObject].deepMerge(Json.obj("style" -> legacyStyle))
  }

  private def migrate(legacy: JsObject, pages: CmsPage*): Unit = {
    setupEnvBlocking(
      tenants = Seq(tenant),
      cmsPages = pages
    )

    Await.result(
      evolution_1920_d.migrateTenant(legacy, daikokuComponents.env.dataStore),
      10.seconds
    )
  }

  private def servedAt(path: String): Option[String] = {
    val pageAtPath = Await.result(
      daikokuComponents.env.dataStore.cmsRepo.findByPath(tenant.id, path),
      5.seconds
    )

    pageAtPath.map(page => page.forwardRef.getOrElse(page.id).value)
  }

  private def pathOf(pageId: String): Option[String] = {
    val found = Await.result(
      daikokuComponents.env.dataStore.cmsRepo
        .forTenant(tenant)
        .findById(pageId),
      5.seconds
    )

    found.flatMap(_.path)
  }

  "The evolution to conventional CMS page paths" should {
    "serve at / a home page chosen at another path" in {
      migrate(
        legacyTenant(homePageVisible = true)("homeCmsPage" -> "welcome"),
        page("welcome", "/welcome")
      )

      servedAt("/") mustBe Some("welcome")
    }

    "keep / for the chosen home page when another page shares it" in {
      migrate(
        legacyTenant(homePageVisible = true)("homeCmsPage" -> "chosen"),
        page("old-home", "/"),
        page("chosen", "/")
      )

      servedAt("/") mustBe Some("chosen")
      pathOf("old-home") mustBe None
    }

    "forward an occupied /404 to the chosen 404 page" in {
      migrate(
        legacyTenant(homePageVisible = true)("notFoundCmsPage" -> "oops"),
        page("template-404", "/404"),
        page("oops", "/oops")
      )

      servedAt("/404") mustBe Some("oops")
    }

    "leave / alone when the home page was not visible" in {
      migrate(
        legacyTenant(homePageVisible = false)("homeCmsPage" -> "welcome"),
        page("welcome", "/welcome")
      )

      servedAt("/") mustBe None
    }

    "serve the login required page even when the home page was not visible" in {
      migrate(
        legacyTenant(homePageVisible = false)(
          "authenticatedCmsPage" -> "please-login"
        ),
        page("please-login", "/please-login")
      )

      servedAt("/login-required") mustBe Some("please-login")
    }
  }
}
