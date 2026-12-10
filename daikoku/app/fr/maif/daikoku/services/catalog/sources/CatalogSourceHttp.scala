package fr.maif.daikoku.services.catalog.sources

import fr.maif.daikoku.domain.{RemoteCatalog, RemoteCatalogError}
import fr.maif.daikoku.env.Env
import fr.maif.daikoku.services.catalog.{CatalogSource, RemoteEntity}
import play.api.Logger
import play.api.libs.json._

import java.net.URI
import java.util.concurrent.TimeUnit
import scala.concurrent.duration.Duration
import scala.concurrent.{ExecutionContext, Future}
import scala.util.Try

class CatalogSourceHttp extends CatalogSource {

  private val logger = Logger("daikoku-remote-catalog-source-http")

  override def sourceKind: String = "http"

  private def isHttpUrl(url: String): Boolean =
    Try(new URI(url)).toOption
      .flatMap(uri => Option(uri.getScheme))
      .exists(scheme => scheme == "http" || scheme == "https")

  // e.g. ("http://host/catalog/listing.yaml", "team.yaml") -> "http://host/catalog/team.yaml"
  private def listedFileUrl(listingUrl: String, relativePath: String): String =
    s"${listingUrl.substring(0, listingUrl.lastIndexOf('/'))}/$relativePath"

  override def fetch(catalog: RemoteCatalog)(implicit
      ec: ExecutionContext,
      env: Env
  ): Future[Either[Seq[RemoteCatalogError], Seq[RemoteEntity]]] = {
    val url = (catalog.source.config \ "url").asOpt[String].getOrElse("")
    val headers = (catalog.source.config \ "headers")
      .asOpt[Map[String, String]]
      .getOrElse(Map.empty)
    val timeout =
      (catalog.source.config \ "timeout").asOpt[Long].getOrElse(30000L)
    val sourceName = url

    val blocked =
      if (url.isEmpty) {
        Some(RemoteCatalogError(sourceKind, "No URL configured"))
      } else if (!isHttpUrl(url)) {
        Some(
          RemoteCatalogError(sourceKind, s"'$url' is not an http or https URL")
        )
      } else {
        SourceUtils.checkHostAllowed(url, sourceName, env)
      }

    blocked match {
      case Some(error) => Future.successful(Left(Seq(error)))
      case None =>
        fetchUrl(url, headers, timeout, env).flatMap {
          case Left(err) =>
            Future.successful(
              Left(Seq(SourceUtils.fetchError(sourceName, err)))
            )
          case Right(rawContent) =>
            SourceUtils.isDeployListing(rawContent) match {
              case Some(arr) =>
                SourceUtils.resolveDeployListing(
                  arr,
                  relativePath =>
                    fetchUrl(
                      listedFileUrl(url, relativePath),
                      headers,
                      timeout,
                      env
                    ),
                  relativePath => listedFileUrl(url, relativePath)
                )
              case None =>
                Future.successful(
                  SourceUtils.parseEntityContent(rawContent, sourceName)
                )
            }
        }
    }
  }

  private def fetchUrl(
      url: String,
      headers: Map[String, String],
      timeout: Long,
      env: Env
  )(implicit
      ec: ExecutionContext
  ): Future[Either[JsValue, String]] = {
    env.wsClient
      .url(url)
      .withRequestTimeout(Duration(timeout, TimeUnit.MILLISECONDS))
      .withHttpHeaders(headers.toSeq*)
      .get()
      .map { resp =>
        if (resp.status == 200) {
          Right(resp.body): Either[JsValue, String]
        } else {
          Left(
            Json.obj("error" -> s"HTTP ${resp.status} returned by $url")
          ): Either[JsValue, String]
        }
      }
      .recover { case e: Throwable =>
        logger.error(s"Error fetching from $url", e)
        Left(
          Json.obj("error" -> s"Error fetching from HTTP: ${e.getMessage}")
        ): Either[JsValue, String]
      }
  }
}
