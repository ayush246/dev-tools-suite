/**
 * Compact built-in catalogue of common AWS actions, used to describe actions and expand wildcards.
 * Not exhaustive: actions outside this list are described from their name and marked "unknown".
 * Access levels follow the IAM docs' categories, derived from the action's verb (with overrides).
 */

export type Level = 'List' | 'Read' | 'Write' | 'Permissions' | 'Tagging';

export const LEVEL_LABEL: Record<Level, string> = {
  List: 'list', Read: 'read', Write: 'write', Permissions: 'permissions management', Tagging: 'tagging',
};

interface Service { name: string; actions: string[] }

const svc = (name: string, actions: string) => ({ name, actions: actions.trim().split(/\s+/) });

export const SERVICES: Record<string, Service> = {
  s3: svc('Amazon S3', `GetObject GetObjectVersion GetObjectAcl GetObjectTagging GetObjectAttributes PutObject PutObjectAcl PutObjectTagging
    DeleteObject DeleteObjectVersion DeleteObjectTagging RestoreObject AbortMultipartUpload ListMultipartUploadParts ListBucket ListBucketVersions
    ListBucketMultipartUploads ListAllMyBuckets GetBucketLocation GetBucketPolicy PutBucketPolicy DeleteBucketPolicy GetBucketAcl PutBucketAcl
    GetBucketPolicyStatus GetBucketPublicAccessBlock PutBucketPublicAccessBlock GetEncryptionConfiguration PutEncryptionConfiguration GetBucketVersioning
    PutBucketVersioning GetLifecycleConfiguration PutLifecycleConfiguration GetBucketCORS PutBucketCORS GetBucketWebsite PutBucketWebsite DeleteBucketWebsite
    GetBucketLogging PutBucketLogging GetBucketNotification PutBucketNotification GetBucketTagging PutBucketTagging CreateBucket DeleteBucket
    GetReplicationConfiguration PutReplicationConfiguration ReplicateObject GetAccountPublicAccessBlock PutAccountPublicAccessBlock GetBucketOwnershipControls PutBucketOwnershipControls`),
  ec2: svc('Amazon EC2', `DescribeInstances DescribeImages DescribeSecurityGroups DescribeSubnets DescribeVpcs DescribeVolumes DescribeSnapshots
    DescribeKeyPairs DescribeNetworkInterfaces DescribeRegions DescribeAvailabilityZones DescribeTags DescribeAddresses DescribeRouteTables
    RunInstances StartInstances StopInstances RebootInstances TerminateInstances ModifyInstanceAttribute CreateImage CreateSnapshot DeleteSnapshot
    CreateVolume AttachVolume DetachVolume DeleteVolume CreateSecurityGroup DeleteSecurityGroup AuthorizeSecurityGroupIngress AuthorizeSecurityGroupEgress
    RevokeSecurityGroupIngress RevokeSecurityGroupEgress CreateKeyPair DeleteKeyPair ImportKeyPair AllocateAddress AssociateAddress ReleaseAddress
    CreateNetworkInterface DeleteNetworkInterface CreateTags DeleteTags GetConsoleOutput GetPasswordData ModifySnapshotAttribute ModifyImageAttribute`),
  iam: svc('AWS IAM', `GetUser GetRole GetPolicy GetPolicyVersion GetRolePolicy GetUserPolicy GetGroup GetAccountAuthorizationDetails ListUsers ListRoles
    ListPolicies ListGroups ListAttachedRolePolicies ListAttachedUserPolicies ListRolePolicies ListUserPolicies ListAccessKeys ListPolicyVersions
    ListMFADevices ListInstanceProfiles CreateUser DeleteUser CreateRole DeleteRole CreateGroup DeleteGroup AddUserToGroup RemoveUserFromGroup
    CreatePolicy DeletePolicy CreatePolicyVersion DeletePolicyVersion SetDefaultPolicyVersion AttachUserPolicy DetachUserPolicy AttachRolePolicy
    DetachRolePolicy AttachGroupPolicy DetachGroupPolicy PutUserPolicy DeleteUserPolicy PutRolePolicy DeleteRolePolicy PutGroupPolicy DeleteGroupPolicy
    UpdateAssumeRolePolicy PassRole CreateAccessKey DeleteAccessKey UpdateAccessKey CreateLoginProfile UpdateLoginProfile DeleteLoginProfile
    CreateInstanceProfile AddRoleToInstanceProfile CreateServiceLinkedRole PutRolePermissionsBoundary DeleteRolePermissionsBoundary
    PutUserPermissionsBoundary TagRole UntagRole TagUser UntagUser ChangePassword`),
  lambda: svc('AWS Lambda', `InvokeFunction InvokeFunctionUrl GetFunction GetFunctionConfiguration GetPolicy ListFunctions ListVersionsByFunction ListAliases
    ListEventSourceMappings ListTags CreateFunction DeleteFunction UpdateFunctionCode UpdateFunctionConfiguration PublishVersion CreateAlias UpdateAlias
    DeleteAlias CreateEventSourceMapping UpdateEventSourceMapping DeleteEventSourceMapping AddPermission RemovePermission PutFunctionConcurrency
    CreateFunctionUrlConfig UpdateFunctionUrlConfig GetLayerVersion PublishLayerVersion AddLayerVersionPermission TagResource UntagResource`),
  dynamodb: svc('Amazon DynamoDB', `GetItem BatchGetItem Query Scan DescribeTable ListTables DescribeStream GetRecords GetShardIterator ListStreams
    PutItem UpdateItem DeleteItem BatchWriteItem ConditionCheckItem PartiQLSelect PartiQLInsert PartiQLUpdate PartiQLDelete CreateTable DeleteTable
    UpdateTable CreateBackup RestoreTableFromBackup ExportTableToPointInTime DescribeTimeToLive UpdateTimeToLive TagResource UntagResource ListTagsOfResource`),
  rds: svc('Amazon RDS', `DescribeDBInstances DescribeDBClusters DescribeDBSnapshots DescribeDBClusterSnapshots DescribeDBParameterGroups DescribeDBSubnetGroups
    DescribeDBLogFiles DownloadDBLogFilePortion ListTagsForResource CreateDBInstance DeleteDBInstance ModifyDBInstance RebootDBInstance StartDBInstance
    StopDBInstance CreateDBCluster DeleteDBCluster ModifyDBCluster CreateDBSnapshot DeleteDBSnapshot CopyDBSnapshot ModifyDBSnapshotAttribute
    RestoreDBInstanceFromDBSnapshot RestoreDBClusterFromSnapshot CreateDBClusterSnapshot ModifyDBClusterSnapshotAttribute AddTagsToResource RemoveTagsFromResource`),
  'rds-db': svc('RDS IAM database auth', `connect`),
  kms: svc('AWS KMS', `Encrypt Decrypt ReEncryptFrom ReEncryptTo GenerateDataKey GenerateDataKeyWithoutPlaintext GenerateDataKeyPair GenerateRandom Sign Verify
    DescribeKey GetKeyPolicy GetKeyRotationStatus GetPublicKey ListKeys ListAliases ListGrants ListKeyPolicies ListResourceTags CreateKey CreateAlias
    DeleteAlias UpdateAlias EnableKey DisableKey ScheduleKeyDeletion CancelKeyDeletion EnableKeyRotation DisableKeyRotation PutKeyPolicy CreateGrant
    RetireGrant RevokeGrant TagResource UntagResource`),
  sqs: svc('Amazon SQS', `SendMessage ReceiveMessage DeleteMessage ChangeMessageVisibility GetQueueAttributes GetQueueUrl ListQueues ListQueueTags
    ListDeadLetterSourceQueues CreateQueue DeleteQueue PurgeQueue SetQueueAttributes AddPermission RemovePermission TagQueue UntagQueue`),
  sns: svc('Amazon SNS', `Publish Subscribe Unsubscribe ConfirmSubscription GetTopicAttributes GetSubscriptionAttributes ListTopics ListSubscriptions
    ListSubscriptionsByTopic ListTagsForResource CreateTopic DeleteTopic SetTopicAttributes SetSubscriptionAttributes AddPermission RemovePermission
    TagResource UntagResource`),
  logs: svc('CloudWatch Logs', `CreateLogGroup CreateLogStream PutLogEvents DescribeLogGroups DescribeLogStreams GetLogEvents FilterLogEvents StartQuery
    StopQuery GetQueryResults DeleteLogGroup DeleteLogStream PutRetentionPolicy DeleteRetentionPolicy PutSubscriptionFilter DeleteSubscriptionFilter
    PutResourcePolicy DeleteResourcePolicy AssociateKmsKey TagLogGroup UntagLogGroup TagResource UntagResource ListTagsForResource`),
  cloudwatch: svc('Amazon CloudWatch', `PutMetricData GetMetricData GetMetricStatistics ListMetrics DescribeAlarms DescribeAlarmHistory PutMetricAlarm
    DeleteAlarms SetAlarmState EnableAlarmActions DisableAlarmActions GetDashboard ListDashboards PutDashboard DeleteDashboards TagResource UntagResource`),
  sts: svc('AWS STS', `AssumeRole AssumeRoleWithWebIdentity AssumeRoleWithSAML GetCallerIdentity GetSessionToken GetFederationToken TagSession
    SetSourceIdentity DecodeAuthorizationMessage GetAccessKeyInfo`),
  secretsmanager: svc('Secrets Manager', `GetSecretValue DescribeSecret ListSecrets ListSecretVersionIds GetResourcePolicy BatchGetSecretValue CreateSecret
    PutSecretValue UpdateSecret DeleteSecret RestoreSecret RotateSecret CancelRotateSecret PutResourcePolicy DeleteResourcePolicy TagResource UntagResource`),
  ssm: svc('Systems Manager', `GetParameter GetParameters GetParametersByPath DescribeParameters GetParameterHistory PutParameter DeleteParameter
    DeleteParameters SendCommand StartSession TerminateSession ResumeSession DescribeInstanceInformation GetCommandInvocation ListCommands
    ListCommandInvocations GetDocument DescribeDocument CreateDocument UpdateDocument DeleteDocument AddTagsToResource RemoveTagsFromResource`),
  ecr: svc('Amazon ECR', `GetAuthorizationToken BatchGetImage GetDownloadUrlForLayer BatchCheckLayerAvailability DescribeImages DescribeRepositories
    ListImages GetRepositoryPolicy PutImage InitiateLayerUpload UploadLayerPart CompleteLayerUpload BatchDeleteImage CreateRepository DeleteRepository
    SetRepositoryPolicy DeleteRepositoryPolicy PutLifecyclePolicy StartImageScan TagResource UntagResource`),
  ecs: svc('Amazon ECS', `DescribeClusters DescribeServices DescribeTasks DescribeTaskDefinition DescribeContainerInstances ListClusters ListServices
    ListTasks ListTaskDefinitions RunTask StartTask StopTask CreateService UpdateService DeleteService RegisterTaskDefinition DeregisterTaskDefinition
    CreateCluster DeleteCluster ExecuteCommand TagResource UntagResource`),
  elasticloadbalancing: svc('Elastic Load Balancing', `DescribeLoadBalancers DescribeTargetGroups DescribeTargetHealth DescribeListeners DescribeRules
    DescribeTags CreateLoadBalancer DeleteLoadBalancer ModifyLoadBalancerAttributes CreateTargetGroup DeleteTargetGroup ModifyTargetGroup RegisterTargets
    DeregisterTargets CreateListener DeleteListener ModifyListener CreateRule DeleteRule ModifyRule SetSecurityGroups AddTags RemoveTags`),
  apigateway: svc('API Gateway', `GET POST PUT PATCH DELETE`),
  'execute-api': svc('API Gateway (invoke)', `Invoke ManageConnections InvalidateCache`),
  cloudfront: svc('Amazon CloudFront', `GetDistribution GetDistributionConfig ListDistributions CreateDistribution UpdateDistribution DeleteDistribution
    CreateInvalidation GetInvalidation ListInvalidations CreateOriginAccessControl GetOriginAccessControl ListOriginAccessControls TagResource UntagResource`),
  route53: svc('Amazon Route 53', `GetHostedZone ListHostedZones ListHostedZonesByName ListResourceRecordSets GetChange GetHealthCheck ListHealthChecks
    ChangeResourceRecordSets CreateHostedZone DeleteHostedZone CreateHealthCheck UpdateHealthCheck DeleteHealthCheck ChangeTagsForResource ListTagsForResource`),
  cloudformation: svc('CloudFormation', `DescribeStacks DescribeStackEvents DescribeStackResources ListStacks GetTemplate ValidateTemplate CreateStack
    UpdateStack DeleteStack CreateChangeSet ExecuteChangeSet DeleteChangeSet DescribeChangeSet`),
};

const PERMISSIONS = new Set([
  's3:putbucketpolicy', 's3:deletebucketpolicy', 's3:putbucketacl', 's3:putobjectacl', 's3:putbucketpublicaccessblock', 's3:putaccountpublicaccessblock',
  's3:putbucketownershipcontrols', 'kms:putkeypolicy', 'kms:creategrant', 'kms:retiregrant', 'kms:revokegrant', 'lambda:addpermission',
  'lambda:removepermission', 'lambda:addlayerversionpermission', 'sqs:addpermission', 'sqs:removepermission', 'sns:addpermission',
  'sns:removepermission', 'ecr:setrepositorypolicy', 'ecr:deleterepositorypolicy', 'secretsmanager:putresourcepolicy',
  'secretsmanager:deleteresourcepolicy', 'logs:putresourcepolicy', 'logs:deleteresourcepolicy', 'ec2:modifysnapshotattribute',
  'ec2:modifyimageattribute', 'rds:modifydbsnapshotattribute', 'rds:modifydbclustersnapshotattribute',
]);

/** Access level of one concrete action like `s3:GetObject`. */
export function levelOf(action: string): Level {
  const a = action.toLowerCase();
  const [service, name = ''] = a.split(':');
  if (PERMISSIONS.has(a)) return 'Permissions';
  if (service === 'iam' && /^(attach|detach|put|delete)\w*polic|^createpolicy|^setdefaultpolicyversion|^updateassumerolepolicy|^(put|delete)\w*permissionsboundary/.test(name)) return 'Permissions';
  if (/^(tag|untag)|tagging$|^(add|remove)tags|^changetagsfor|^createtags|^deletetags/.test(name)) return 'Tagging';
  if (/^list/.test(name)) return 'List';
  if (/^(get|describe|head|batchget|query|scan|select|lookup|search|download|filter|partiqlselect|receive|generaterandom|verify)/.test(name)) {
    // A few "Get"s hand out credentials or secrets — still Read in the IAM docs.
    return 'Read';
  }
  if (service === 'execute-api' || service === 'apigateway') return /^get$/.test(name) ? 'Read' : 'Write';
  return 'Write';
}

/** Turn an IAM action pattern into a case-insensitive regexp (IAM wildcards: * and ?). */
export function patternRe(p: string): RegExp {
  return new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
}

/** Known actions matched by a pattern like `s3:Get*` (canonical casing). */
export function expand(pattern: string): string[] {
  const re = patternRe(pattern);
  const [svcPat] = pattern.split(':');
  const out: string[] = [];
  for (const [k, s] of Object.entries(SERVICES)) {
    if (svcPat !== '*' && !patternRe(svcPat).test(k)) continue;
    for (const a of s.actions) if (re.test(`${k}:${a}`)) out.push(`${k}:${a}`);
  }
  return out;
}

export function isKnown(action: string): boolean {
  const [k, a = ''] = action.split(':');
  const s = SERVICES[k.toLowerCase()];
  return !!s && s.actions.some(x => x.toLowerCase() === a.toLowerCase());
}

export function serviceName(prefix: string): string {
  return SERVICES[prefix.toLowerCase()]?.name ?? prefix;
}

/** "GetObject" → "get object". */
export function humanize(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase();
}

/** Well-known service principals. */
export const SERVICE_PRINCIPALS: Record<string, string> = {
  'lambda.amazonaws.com': 'AWS Lambda', 'ec2.amazonaws.com': 'Amazon EC2', 'ecs-tasks.amazonaws.com': 'ECS tasks',
  'states.amazonaws.com': 'Step Functions', 'events.amazonaws.com': 'EventBridge', 'sns.amazonaws.com': 'Amazon SNS',
  's3.amazonaws.com': 'Amazon S3', 'cloudfront.amazonaws.com': 'CloudFront', 'apigateway.amazonaws.com': 'API Gateway',
  'logs.amazonaws.com': 'CloudWatch Logs', 'delivery.logs.amazonaws.com': 'AWS log delivery', 'cloudtrail.amazonaws.com': 'CloudTrail',
  'codebuild.amazonaws.com': 'CodeBuild', 'codepipeline.amazonaws.com': 'CodePipeline', 'elasticloadbalancing.amazonaws.com': 'Elastic Load Balancing',
  'rds.amazonaws.com': 'Amazon RDS', 'firehose.amazonaws.com': 'Kinesis Firehose', 'glue.amazonaws.com': 'AWS Glue',
  'scheduler.amazonaws.com': 'EventBridge Scheduler', 'edgelambda.amazonaws.com': 'Lambda@Edge', 'sqs.amazonaws.com': 'Amazon SQS',
  'cognito-identity.amazonaws.com': 'Cognito identity pools', 'monitoring.rds.amazonaws.com': 'RDS enhanced monitoring',
};
