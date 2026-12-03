import 'reflect-metadata';
import { EmailRelayController } from './email-relay.controller';
import { EmailService } from './email.service';

// Dedicated API Gateway integration. No calendar database or push access.
const relay = new EmailRelayController(new EmailService());
export async function handler(event: any) {
  if (event.routeKey !== 'POST /internal/email/deliver') return {statusCode:404};
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body,'base64').toString('utf8') : event.body;
    await relay.deliver(event.headers?.authorization,JSON.parse(raw));
    return {statusCode:200,body:'{"delivered":true}'};
  } catch (e) {
    const statusCode = e instanceof SyntaxError ? 400 : e?.getStatus?.() ?? 503;
    return {statusCode,body:'{"delivered":false}'};
  }
}
