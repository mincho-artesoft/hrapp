import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import { LambdaClient, UpdateFunctionConfigurationCommand } from '@aws-sdk/client-lambda';

const region = 'us-east-1';
const name = 'cloud-calendars-api';
if (process.env.ALLOW_PRODUCTION_DEPLOY !== 'I_UNDERSTAND_THIS_UPDATES_LIVE') {
  throw new Error('Production release approval required');
}
function aws(args, input) {
  return JSON.parse(execFileSync('aws', [...args, '--region', region, '--output', 'json'], {
    encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'],
  }) || '{}');
}
const account = aws(['sts', 'get-caller-identity']).Account;
if (account !== '303803840503') throw new Error('Not the Cloud Calendars AWS account');
const fn = aws(['lambda', 'get-function-configuration', '--function-name', name]);
if (fn.Environment?.Variables?.CAL_BUCKET !== 'cal.cloud-calendars.com' ||
    fn.Environment?.Variables?.CALENDAR_STORAGE_URL !== 'https://storage.cloud-calendars.com' ||
    fn.Role !== 'arn:aws:iam::303803840503:role/cloud-calendars-api' ||
    fn.FunctionArn !== 'arn:aws:lambda:us-east-1:303803840503:function:cloud-calendars-api') {
  throw new Error('Unexpected calendar deployment');
}

const keyId = '622H394VG7', teamId = '8293TNMX6S';
const keyFile = new URL(`../.local-secrets/AuthKey_${keyId}.p8`,import.meta.url);
const variables = { ...fn.Environment.Variables };
if (!variables.APNS_PRIVATE_KEY) {
  if (!/^[A-Z0-9]{10}$/.test(keyId ?? '') || teamId !== '8293TNMX6S') throw new Error('Invalid key metadata');
  const privateKey = readFileSync(keyFile, 'utf8');
  const parsed = createPrivateKey(privateKey);
  if (parsed.asymmetricKeyType !== 'ec' || parsed.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('Expected APNs P-256 key');
  Object.assign(variables, { APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_PRIVATE_KEY: privateKey });
}
if (!variables.APNS_PRIVATE_KEY) throw new Error('Supply the existing APNs-enabled key file first');
if (variables.PUSH_QUEUE_URL && !variables.PUSH_QUEUE_URL.endsWith('/'+name+'-push')) throw new Error('Unexpected push transport');
const dlqName = `${name}-push-dlq`;
const dlq = aws(['sqs', 'create-queue', '--queue-name', dlqName, '--attributes', JSON.stringify({
  MessageRetentionPeriod: '1209600', SqsManagedSseEnabled: 'true',
})]).QueueUrl;
const dlqArn = aws(['sqs', 'get-queue-attributes', '--queue-url', dlq, '--attribute-names', 'QueueArn']).Attributes.QueueArn;
const queue = aws(['sqs', 'create-queue', '--queue-name', `${name}-push`, '--attributes', JSON.stringify({
  VisibilityTimeout: '180', MessageRetentionPeriod: '345600', SqsManagedSseEnabled: 'true',
  RedrivePolicy: JSON.stringify({ deadLetterTargetArn: dlqArn, maxReceiveCount: 5 }),
})]).QueueUrl;
const queueArn = aws(['sqs', 'get-queue-attributes', '--queue-url', queue, '--attribute-names', 'QueueArn']).Attributes.QueueArn;
aws(['iam', 'put-role-policy', '--role-name', name, '--policy-name', 'cloud-calendars-push-delivery', '--policy-document', JSON.stringify({
  Version: '2012-10-17', Statement: [
    { Effect: 'Allow', Action: ['sqs:SendMessage', 'sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'], Resource: queueArn },
  ],
})]);
Object.assign(variables, { PUSH_QUEUE_URL: queue, APNS_ALLOWED_ENVIRONMENTS: 'sandbox,production' });
if (Buffer.byteLength(JSON.stringify(variables)) > 4096) throw new Error('Lambda environment exceeds 4 KB');
// Send directly through the SDK, never a command-line argument or a temp file.
try { await new LambdaClient({ region }).send(new UpdateFunctionConfigurationCommand({
  FunctionName: name, RevisionId: fn.RevisionId, Environment: { Variables: variables },
})); } catch (error) { throw new Error('Lambda push configuration failed: ' + error.name); }
aws(['lambda', 'wait', 'function-updated', '--function-name', name]);
const mappings = aws(['lambda', 'list-event-source-mappings', '--function-name', name, '--event-source-arn', queueArn]);
if (!mappings.EventSourceMappings.length) {
  aws(['lambda', 'create-event-source-mapping', '--function-name', name, '--event-source-arn', queueArn,
    '--batch-size', '1', '--function-response-types', 'ReportBatchItemFailures', '--enabled']);
}
aws(['cloudwatch', 'put-metric-alarm', '--alarm-name', `${name}-undelivered-notifications`,
  '--namespace', 'AWS/SQS', '--metric-name', 'ApproximateNumberOfMessagesVisible',
  '--dimensions', `Name=QueueName,Value=${dlqName}`, '--statistic', 'Maximum', '--period', '60',
  '--evaluation-periods', '1', '--threshold', '0', '--comparison-operator', 'GreaterThanThreshold',
  '--treat-missing-data', 'notBreaching']);
console.log('Cloud Calendars production push configuration complete.');
