package fr.maif.daikoku.login

import ch.qos.logback.classic.{Level, Logger}
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import org.scalatestplus.play.PlaySpec
import org.slf4j.LoggerFactory
import play.api.test.FakeRequest

import scala.concurrent.{Await, ExecutionContext}
import scala.concurrent.duration.*
import scala.jdk.CollectionConverters.*

class OAuth2SupportSpec extends PlaySpec {
  implicit val ec: ExecutionContext = ExecutionContext.global

  "OAuth2 callback diagnostics" should {
    "log known authorization errors without logging callback parameters" in {
      val logger = LoggerFactory.getLogger("oauth2-config").asInstanceOf[Logger]
      val originalLevel = logger.getLevel
      val appender = new ListAppender[ILoggingEvent]()
      appender.start()
      logger.addAppender(appender)
      logger.setLevel(Level.DEBUG)

      try {
        val requests = Seq(
          "/callback?error=access_denied&error_description=private-description",
          "/callback?error=private-error",
          "/callback"
        )
        requests.foreach { uri =>
          val result = OAuth2Support
            .bindUser(
              FakeRequest("GET", uri),
              OAuth2Config(),
              null,
              null
            )
            .value
          Await.result(result, 5.seconds).isLeft mustBe true
        }

        val messages = appender.list.asScala.map(_.getFormattedMessage).toSeq
        messages.exists(_.contains("error=access_denied")) mustBe true
        messages.exists(_.contains("error=other")) mustBe true
        messages.exists(
          _.contains("missing the authorization code")
        ) mustBe true
        messages.exists(_.contains("private-description")) mustBe false
        messages.exists(_.contains("private-error")) mustBe false
      } finally {
        logger.detachAppender(appender)
        logger.setLevel(originalLevel)
        appender.stop()
      }
    }
  }
}
