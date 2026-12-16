import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { configureApp } from "./app.setup";
import { assertEnvironmentSafe } from "./common/environment.guard";
import { flushMonitoring, initMonitoring } from "./common/monitoring";

async function bootstrap() {
  initMonitoring(); // error alerts (Sentry), only when SENTRY_DSN is set
  assertEnvironmentSafe(); // a staging service pointed at the wrong database or a live payment key stops here
  // rawBody keeps the exact bytes of each request: the Paystack webhook signature is computed over them.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  // Behind a load balancer, req.ip must be the client's address (OTP rate limits depend on it).
  if (process.env.TRUST_PROXY)
    app.set(
      "trust proxy",
      Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY,
    );
  // The address written to the audit trail and used by the rate limits is the caller's only if the proxy count is right. Say so loudly instead of recording a proxy's address.
  if (!process.env.TRUST_PROXY && (process.env.NODE_ENV === "production" || process.env.APP_ENV === "staging"))
    console.warn("TRUST_PROXY is not set: behind a load balancer every request will appear to come from the balancer's address (audit trail, rate limits). Set it to the number of proxies in front of the API.");
  app.disable("x-powered-by");
  // Browsers may call the API from the admin portal and from the public website (its driver sign-up form). Comma-separated lists of addresses.
  const origins = [process.env.ADMIN_ORIGIN, process.env.WEBSITE_ORIGIN]
    .flatMap((v) => (v ?? "").split(","))
    .map((v) => v.trim())
    .filter(Boolean);
  if (origins.length) app.enableCors({ origin: origins, credentials: true }); // credentials: the website's sign-in cookie (auth/web-session.ts); the admin portal and apps still use headers
  configureApp(app);
  app.enableShutdownHooks();
  process.once("SIGTERM", () => void flushMonitoring()); // let the last error reports out when a deploy stops the old version
  await app.listen(process.env.PORT || 3000, "0.0.0.0");
}
bootstrap();
