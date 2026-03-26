"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReviewAnalysisStack = void 0;
const cdk = require("aws-cdk-lib");
const lambda = require("aws-cdk-lib/aws-lambda");
const lambdaEvent = require("aws-cdk-lib/aws-lambda-event-sources");
const ddb = require("aws-cdk-lib/aws-dynamodb");
const iam = require("aws-cdk-lib/aws-iam");
const sqs = require("aws-cdk-lib/aws-sqs");
const kinesis = require("aws-cdk-lib/aws-kinesis");
const athena = require("aws-cdk-lib/aws-athena");
const glue = require("@aws-cdk/aws-glue-alpha");
const cdk_nag_1 = require("cdk-nag");
const aws_dynamodbstreams_lambda_1 = require("@aws-solutions-constructs/aws-dynamodbstreams-lambda");
const aws_kinesisstreams_kinesisfirehose_s3_1 = require("@aws-solutions-constructs/aws-kinesisstreams-kinesisfirehose-s3");
const base = require("../../lib/template/stack/base/base-stack");
class ReviewAnalysisStack extends base.BaseStack {
    constructor(appContext, stackConfig) {
        super(appContext, stackConfig);
        const ddbConfig = this.commonProps.appConfig.Stack.ReviewBackend.DdbConfig;
        const backendTableName = ddbConfig.DdbTableName;
        const backendTablePartitionKey = ddbConfig.DdbTablePartitionKey;
        const backendTableSortKey = ddbConfig.DdbTableSortKey;
        // Step 1: Create analytics data lake storage (S3) for processed review events.
        const kinesisBucket = this.createSecureS3Bucket({
            bucketId: 'kinesis-bucket',
            serverAccessLogsBucket: this.createSecureS3Bucket({ bucketId: 'kinesis-access' })
        });
        // Step 2: Register metadata (Glue database/table) so Athena can query S3 data.
        const glueDatabase = new glue.Database(this, 'review-database', {
            databaseName: this.withStackName(stackConfig.GlueConfig.GlueDatabaseName).toLowerCase(),
        });
        const glueTable = new glue.Table(this, 'comprehend-table', {
            database: glueDatabase,
            tableName: this.withStackName(stackConfig.GlueConfig.GlueTableName).toLowerCase(),
            dataFormat: glue.DataFormat.PARQUET,
            bucket: kinesisBucket,
            columns: this.loadTableSchemaColumns(backendTablePartitionKey, backendTableSortKey)
        });
        // Step 3: Create stream pipeline: Kinesis Data Stream -> Firehose -> S3 (with JSON->Parquet conversion).
        const kinesisPipeline = this.createKinesisPipeline(stackConfig.KinesisConfig, kinesisBucket, glueDatabase, glueTable);
        // Step 4: Subscribe a Lambda to DynamoDB Streams and push enriched records to Kinesis.
        this.createDdbToLambda(stackConfig.LambdaConfig, backendTableName, kinesisPipeline);
        // Step 5: Create Athena workgroup + saved queries for sentiment/entities/syntax analysis tables.
        const athenaBucket = this.createAthenaResources(stackConfig.AthenaConfig, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey);
        // Step 6: Create QuickSight access role (dashboard creation itself is still manual).
        this.createQuickSightRole([
            kinesisBucket, athenaBucket
        ]);
        this.nagSuppress();
    }
    createKinesisPipeline(config, kinesisBucket, glueDatabase, glueTable) {
        // Runtime pipeline:
        // analysis Lambda writes records to stream -> Firehose buffers/converts -> S3 stores queryable parquet files.
        const pipeline = new aws_kinesisstreams_kinesisfirehose_s3_1.KinesisStreamsToKinesisFirehoseToS3(this, 'stream-firehose-s3', {
            kinesisStreamProps: {
                streamName: this.withStackName(config.KinesisStreamName),
                encryption: kinesis.StreamEncryption.MANAGED
            },
            kinesisFirehoseProps: {
                deliveryStreamType: 'KinesisStreamAsSource',
                deliveryStreamName: this.withStackName(config.KinesisFireHoseName),
                extendedS3DestinationConfiguration: {
                    bucketArn: kinesisBucket.bucketArn,
                    compressionFormat: 'UNCOMPRESSED',
                    bufferingHints: {
                        sizeInMBs: 64,
                        intervalInSeconds: 60
                    },
                    dataFormatConversionConfiguration: {
                        enabled: true,
                        inputFormatConfiguration: {
                            deserializer: { openXJsonSerDe: {} }
                        },
                        outputFormatConfiguration: {
                            serializer: { parquetSerDe: {} }
                        },
                        schemaConfiguration: {
                            region: this.commonProps.appConfig.Project.Region,
                            roleArn: this.createFireHoseRole().roleArn,
                            versionId: 'LATEST',
                            databaseName: glueDatabase.databaseName,
                            tableName: glueTable.tableName
                        },
                    }
                }
            },
            existingBucketObj: kinesisBucket,
        });
        this.putParameter(`${config.KinesisStreamName}StreamName`, pipeline.kinesisStream.streamName);
        this.putParameter(`${config.KinesisFireHoseName}HoseName`, pipeline.kinesisFirehose.deliveryStreamName);
        return pipeline;
    }
    createDdbToLambda(config, backendTableName, kinesisPipeline) {
        var _a;
        // Link to the existing backend table that was created in ReviewBackendStack.
        const backendTableArn = this.getParameter(`${backendTableName}TableArn`);
        const backendTableStreamArn = this.getParameter(`${backendTableName}TableStreamArn`);
        const backendTable = ddb.Table.fromTableAttributes(this, 'backend-table', {
            tableArn: backendTableArn,
            tableStreamArn: backendTableStreamArn
        });
        // This Lambda is triggered by DynamoDB inserts and enriches text with Comprehend entities/syntax.
        const streamLambda = new aws_dynamodbstreams_lambda_1.DynamoDBStreamsToLambda(this, 'dynamodbstreams-lambda', {
            existingTableInterface: backendTable,
            lambdaFunctionProps: {
                functionName: this.withStackName(config.LambdaFuncName),
                runtime: lambda.Runtime.PYTHON_3_9,
                code: lambda.Code.fromAsset(config.LambdaFuncCode),
                handler: config.LambdaFuncHandler,
                memorySize: config.LambdaFuncMemory,
                environment: {
                    STREAM_NAME: kinesisPipeline.kinesisStream.streamName,
                    STREAM_BATCH_SIZE: config.StreamBatchSize
                },
                deadLetterQueue: new sqs.Queue(this, 'stream-lambda-dlq', { encryption: sqs.QueueEncryption.KMS_MANAGED }),
            },
            dynamoEventSourceProps: {
                startingPosition: lambda.StartingPosition.LATEST,
                batchSize: config.LambdaFuncBatch,
                maxBatchingWindow: cdk.Duration.minutes(config.LambdaFuncWindow),
                onFailure: new lambdaEvent.SqsDlq(new sqs.Queue(this, 'sqs-dlq', { encryption: sqs.QueueEncryption.KMS_MANAGED })),
            }
        });
        kinesisPipeline.kinesisStream.grantWrite(streamLambda.lambdaFunction);
        // Permission for Comprehend batch APIs used in codes/lambda/review-analysis/src/handler.py.
        (_a = streamLambda.lambdaFunction.role) === null || _a === void 0 ? void 0 : _a.addToPrincipalPolicy(new iam.PolicyStatement({
            resources: ['*'],
            actions: ['comprehend:BatchDetectEntities', 'comprehend:BatchDetectSyntax'],
        }));
        this.putParameter(`${config.LambdaFuncName}FunctionArn`, streamLambda.lambdaFunction.functionArn);
    }
    createAthenaResources(cofig, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey) {
        // Athena query results are written to a separate S3 bucket.
        const athenaBucket = this.createSecureS3Bucket({
            bucketId: 'athena-bucket',
            serverAccessLogsBucket: this.createSecureS3Bucket({ bucketId: 'athena-access' })
        });
        const athenaWorkGroup = new athena.CfnWorkGroup(this, 'athena-wg', {
            name: this.withStackName(cofig.AtheanGroupName).toLowerCase(),
            workGroupConfiguration: {
                resultConfiguration: {
                    outputLocation: `s3://${athenaBucket.bucketName}/query/`
                }
            }
        });
        // Pre-create reusable named queries so demo/report users can run analytics immediately.
        this.createAthenaQueriesSentiment(cofig, athenaWorkGroup, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey);
        this.createAthenaQueriesEntities(cofig, athenaWorkGroup, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey);
        this.createAthenaQueriesSyntax(cofig, athenaWorkGroup, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey);
        return athenaBucket;
    }
    createQuickSightRole(bucketList) {
        const quicksightRole = new iam.Role(this, 'quicksight-role', {
            assumedBy: new iam.ServicePrincipal('quicksight.amazonaws.com'),
        });
        this.exportOutput('QuickSightRole', quicksightRole.roleName);
        quicksightRole.addToPrincipalPolicy(new iam.PolicyStatement({
            actions: [
                'iam:List*',
            ],
            resources: [
                '*'
            ],
        }));
        quicksightRole.addToPrincipalPolicy(new iam.PolicyStatement({
            actions: [
                's3:ListAllMyBuckets',
            ],
            resources: [
                'arn:aws:s3:::*'
            ],
        }));
        quicksightRole.addToPrincipalPolicy(new iam.PolicyStatement({
            actions: [
                's3:ListBucket',
                's3:ListBucketMultipartUploads',
                's3:GetBucketLocation',
            ],
            resources: bucketList.map(bucket => bucket.bucketArn)
        }));
        quicksightRole.addToPrincipalPolicy(new iam.PolicyStatement({
            actions: [
                's3:GetObject',
                's3:GetObjectVersion',
                's3:PutObject',
                's3:AbortMultipartUpload',
                's3:ListMultipartUploadParts',
            ],
            resources: bucketList.map(bucket => bucket.bucketArn + '/*')
        }));
        quicksightRole.addManagedPolicy(iam.ManagedPolicy.fromManagedPolicyArn(this, 'AWSQuicksightAthenaAccess', 'arn:aws:iam::aws:policy/service-role/AWSQuicksightAthenaAccess'));
    }
    createFireHoseRole() {
        const hoseRole = new iam.Role(this, 'host-role', {
            assumedBy: new iam.ServicePrincipal('firehose.amazonaws.com'),
        });
        hoseRole.addManagedPolicy({ managedPolicyArn: 'arn:aws:iam::aws:policy/service-role/AWSGlueServiceRole' });
        hoseRole.addManagedPolicy({ managedPolicyArn: 'arn:aws:iam::aws:policy/AWSLambda_FullAccess' });
        hoseRole.addManagedPolicy({ managedPolicyArn: 'arn:aws:iam::aws:policy/AmazonKinesisFullAccess' });
        hoseRole.addToPolicy(new iam.PolicyStatement({
            resources: ['*'],
            actions: ['kms:*'],
        }));
        hoseRole.addToPolicy(new iam.PolicyStatement({
            resources: ['*'],
            actions: ['logs:*'],
        }));
        hoseRole.addToPolicy(new iam.PolicyStatement({
            resources: ['*'],
            actions: ['s3:*'],
        }));
        return hoseRole;
    }
    createAthenaQueriesSentiment(config, athenaWorkGroup, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey) {
        const databaseTableName = `"${glueDatabase.databaseName}"."${glueTable.tableName}"`;
        const sentimentTableName = config.AtheanQuerySentiment;
        const athenaQuerySentiment = new athena.CfnNamedQuery(this, `create-${sentimentTableName}`, {
            name: `create-${sentimentTableName}`,
            workGroup: athenaWorkGroup.name,
            database: glueDatabase.databaseName,
            queryString: `CREATE TABLE "${sentimentTableName}" AS
                SELECT ${backendTablePartitionKey}, ${backendTableSortKey}, timestamp,
                sentiment.sentiment as sentiment,
                sentiment.sentimentscore.mixed AS mixed,
                sentiment.sentimentscore.negative AS negative,
                sentiment.sentimentscore.neutral AS neutral,
                sentiment.sentimentscore.positive AS positive
                FROM ${databaseTableName};`
        });
        athenaQuerySentiment.addDependsOn(athenaWorkGroup);
        const athenaQuerySentimentGroupby = new athena.CfnNamedQuery(this, `group-by-${sentimentTableName}`, {
            name: `group-by-${sentimentTableName}`,
            workGroup: athenaWorkGroup.name,
            database: glueDatabase.databaseName,
            queryString: `SELECT sentiment, count(${backendTableSortKey}) as number 
                FROM ${sentimentTableName};`
        });
        athenaQuerySentimentGroupby.addDependsOn(athenaWorkGroup);
    }
    createAthenaQueriesEntities(config, athenaWorkGroup, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey) {
        const databaseTableName = `"${glueDatabase.databaseName}"."${glueTable.tableName}"`;
        const entitiesTableName = config.AtheanQueryEntities;
        const entitiesTempTableName = `temp-${entitiesTableName}`;
        const athenaQueryEntitiesTemp = new athena.CfnNamedQuery(this, `create-${entitiesTempTableName}`, {
            name: `create-${entitiesTempTableName}`,
            workGroup: athenaWorkGroup.name,
            database: glueDatabase.databaseName,
            queryString: `CREATE TABLE "${entitiesTempTableName}" AS
                SELECT ${backendTablePartitionKey}, ${backendTableSortKey}, sentiment.sentiment as sentiment, nested FROM ${databaseTableName}
                CROSS JOIN UNNEST(entities) as t(nested);`
        });
        athenaQueryEntitiesTemp.addDependsOn(athenaWorkGroup);
        const athenaQueryEntities = new athena.CfnNamedQuery(this, `create-${entitiesTableName}`, {
            name: `create-${entitiesTableName}`,
            workGroup: athenaWorkGroup.name,
            database: glueDatabase.databaseName,
            queryString: `CREATE TABLE "${entitiesTableName}" AS
                SELECT ${backendTablePartitionKey}, ${backendTableSortKey}, sentiment,
                nested.beginoffset AS beginoffset,
                nested.endoffset AS endoffset,
                nested.text AS text,
                nested.score AS score,
                nested.type AS category
                FROM "${entitiesTempTableName}";`
        });
        athenaQueryEntities.addDependsOn(athenaWorkGroup);
        athenaQueryEntities.addDependsOn(athenaQueryEntitiesTemp);
    }
    createAthenaQueriesSyntax(config, athenaWorkGroup, glueDatabase, glueTable, backendTablePartitionKey, backendTableSortKey) {
        const databaseTableName = `"${glueDatabase.databaseName}"."${glueTable.tableName}"`;
        const syntaxTableName = config.AtheanQuerySyntax;
        const syntaxTempTableName = `temp-${syntaxTableName}`;
        const athenaQuerySyntaxTemp = new athena.CfnNamedQuery(this, `create-${syntaxTempTableName}`, {
            name: `create-${syntaxTempTableName}`,
            workGroup: athenaWorkGroup.name,
            database: glueDatabase.databaseName,
            queryString: `CREATE TABLE "${syntaxTempTableName}" AS
                SELECT ${backendTablePartitionKey}, ${backendTableSortKey}, sentiment.sentiment as sentiment, nested FROM ${databaseTableName}
                CROSS JOIN UNNEST(syntax) as t(nested);`
        });
        athenaQuerySyntaxTemp.addDependsOn(athenaWorkGroup);
        const athenaQuerySyntax = new athena.CfnNamedQuery(this, `create-${syntaxTableName}`, {
            name: `create-${syntaxTableName}`,
            workGroup: athenaWorkGroup.name,
            database: glueDatabase.databaseName,
            queryString: `CREATE TABLE "${syntaxTableName}" AS
                SELECT ${backendTablePartitionKey}, ${backendTableSortKey}, sentiment,
                nested.beginoffset AS beginoffset,
                nested.endoffset AS endoffset,
                nested.text AS text,
                nested.partofspeech.score AS score,
                nested.partofspeech.tag AS tag
                FROM "${syntaxTempTableName}"
                WHERE nested.partofspeech.tag = 'ADJ' OR nested.partofspeech.tag = 'ADV';`
        });
        athenaQuerySyntax.addDependsOn(athenaWorkGroup);
        athenaQuerySyntax.addDependsOn(athenaQuerySyntaxTemp);
    }
    loadTableSchemaColumns(partitionKey, sortKey) {
        return [
            {
                name: partitionKey,
                type: glue.Schema.STRING,
            }, {
                name: sortKey,
                type: glue.Schema.STRING,
            }, {
                name: 'Timestamp',
                type: glue.Schema.TIMESTAMP,
            }, {
                name: 'Review',
                type: glue.Schema.STRING,
            }, {
                name: 'Sentiment',
                type: glue.Schema.struct([
                    {
                        name: 'Sentiment',
                        type: glue.Schema.STRING,
                    }, {
                        name: 'SentimentScore',
                        type: glue.Schema.struct([
                            {
                                name: 'Mixed',
                                type: glue.Schema.DOUBLE,
                            },
                            {
                                name: 'Negative',
                                type: glue.Schema.DOUBLE,
                            },
                            {
                                name: 'Neutral',
                                type: glue.Schema.DOUBLE,
                            },
                            {
                                name: 'Positive',
                                type: glue.Schema.DOUBLE,
                            }
                        ])
                    }
                ]),
            }, {
                name: 'Entities',
                type: glue.Schema.array(glue.Schema.struct([
                    {
                        name: 'Score',
                        type: glue.Schema.DOUBLE,
                    }, {
                        name: 'Type',
                        type: glue.Schema.STRING
                    }, {
                        name: 'Text',
                        type: glue.Schema.STRING
                    }, {
                        name: 'BeginOffset',
                        type: glue.Schema.INTEGER
                    }, {
                        name: 'EndOffset',
                        type: glue.Schema.INTEGER
                    },
                ]))
            }, {
                name: 'Syntax',
                type: glue.Schema.array(glue.Schema.struct([
                    {
                        name: 'TokenId',
                        type: glue.Schema.INTEGER
                    }, {
                        name: 'Text',
                        type: glue.Schema.STRING
                    }, {
                        name: 'BeginOffset',
                        type: glue.Schema.INTEGER
                    }, {
                        name: 'EndOffset',
                        type: glue.Schema.INTEGER
                    }, {
                        name: 'PartOfSpeech',
                        type: glue.Schema.struct([
                            {
                                name: 'Score',
                                type: glue.Schema.DOUBLE,
                            }, {
                                name: 'Tag',
                                type: glue.Schema.STRING
                            }
                        ])
                    }
                ]))
            }
        ];
    }
    nagSuppress() {
        cdk_nag_1.NagSuppressions.addStackSuppressions(this, [
            {
                id: 'AwsSolutions-S1',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-S2',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-IAM4',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-IAM5',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-SQS3',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-SQS4',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-ATH1',
                reason: 'Demonstrate a stack level suppression.'
            },
            {
                id: 'AwsSolutions-KDF1',
                reason: 'Demonstrate a stack level suppression.'
            },
        ]);
    }
}
exports.ReviewAnalysisStack = ReviewAnalysisStack;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicmV2aWV3LWFuYWx5c2lzLXN0YWNrLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsicmV2aWV3LWFuYWx5c2lzLXN0YWNrLnRzIl0sIm5hbWVzIjpbXSwibWFwcGluZ3MiOiI7OztBQUFBLG1DQUFtQztBQUVuQyxpREFBaUQ7QUFDakQsb0VBQW9FO0FBQ3BFLGdEQUFnRDtBQUNoRCwyQ0FBMkM7QUFDM0MsMkNBQTJDO0FBQzNDLG1EQUFtRDtBQUNuRCxpREFBaUQ7QUFDakQsZ0RBQWdEO0FBQ2hELHFDQUF5QztBQUV6QyxxR0FBK0Y7QUFDL0YsMkhBQXNIO0FBRXRILGlFQUFpRTtBQXlDakUsTUFBYSxtQkFBb0IsU0FBUSxJQUFJLENBQUMsU0FBUztJQUVuRCxZQUFZLFVBQXNCLEVBQUUsV0FBc0M7UUFDdEUsS0FBSyxDQUFDLFVBQVUsRUFBRSxXQUFXLENBQUMsQ0FBQztRQUUvQixNQUFNLFNBQVMsR0FBRyxJQUFJLENBQUMsV0FBVyxDQUFDLFNBQVMsQ0FBQyxLQUFLLENBQUMsYUFBYSxDQUFDLFNBQVMsQ0FBQztRQUMzRSxNQUFNLGdCQUFnQixHQUFXLFNBQVMsQ0FBQyxZQUFZLENBQUM7UUFDeEQsTUFBTSx3QkFBd0IsR0FBVyxTQUFTLENBQUMsb0JBQW9CLENBQUM7UUFDeEUsTUFBTSxtQkFBbUIsR0FBVyxTQUFTLENBQUMsZUFBZSxDQUFDO1FBRTlELCtFQUErRTtRQUMvRSxNQUFNLGFBQWEsR0FBRyxJQUFJLENBQUMsb0JBQW9CLENBQUM7WUFDNUMsUUFBUSxFQUFFLGdCQUFnQjtZQUMxQixzQkFBc0IsRUFBRSxJQUFJLENBQUMsb0JBQW9CLENBQUMsRUFBQyxRQUFRLEVBQUUsZ0JBQWdCLEVBQUMsQ0FBQztTQUNsRixDQUFDLENBQUE7UUFFRiwrRUFBK0U7UUFDL0UsTUFBTSxZQUFZLEdBQUcsSUFBSSxJQUFJLENBQUMsUUFBUSxDQUFDLElBQUksRUFBRSxpQkFBaUIsRUFBRTtZQUM1RCxZQUFZLEVBQUUsSUFBSSxDQUFDLGFBQWEsQ0FBQyxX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QyxNQUFNOzZCQUMzQixFQUFFO2dDQUNDLElBQUksRUFBRSxLQUFLO2dDQUNYLElBQUksRUFBRSxJQUFJLENBQUMsTUFBTSxDQUFDLE1BQU07NkJBQzNCO3lCQUNKLENBQUM7cUJBQ0w7aUJBQ0osQ0FBQyxDQUFDO2FBQ047U0FDSixDQUFDO0lBQ04sQ0FBQztJQUVPLFdBQVc7UUFDZix5QkFBZSxDQUFDLG9CQUFvQixDQUFDLElBQUksRUFBRTtZQUN2QztnQkFDSSxFQUFFLEVBQUUsaUJBQWlCO2dCQUNyQixNQUFNLEVBQUUsd0NBQXdDO2FBQ25EO1lBQ0Q7Z0JBQ0ksRUFBRSxFQUFFLGlCQUFpQjtnQkFDckIsTUFBTSxFQUFFLHdDQUF3QzthQUNuRDtZQUNEO2dCQUNJLEVBQUUsRUFBRSxtQkFBbUI7Z0JBQ3ZCLE1BQU0sRUFBRSx3Q0FBd0M7YUFDbkQ7WUFDRDtnQkFDSSxFQUFFLEVBQUUsbUJBQW1CO2dCQUN2QixNQUFNLEVBQUUsd0NBQXdDO2FBQ25EO1lBQ0Q7Z0JBQ0ksRUFBRSxFQUFFLG1CQUFtQjtnQkFDdkIsTUFBTSxFQUFFLHdDQUF3QzthQUNuRDtZQUNEO2dCQUNJLEVBQUUsRUFBRSxtQkFBbUI7Z0JBQ3ZCLE1BQU0sRUFBRSx3Q0FBd0M7YUFDbkQ7WUFDRDtnQkFDSSxFQUFFLEVBQUUsbUJBQW1CO2dCQUN2QixNQUFNLEVBQUUsd0NBQXdDO2FBQ25EO1lBQ0Q7Z0JBQ0ksRUFBRSxFQUFFLG1CQUFtQjtnQkFDdkIsTUFBTSxFQUFFLHdDQUF3QzthQUNuRDtTQUNKLENBQUMsQ0FBQztJQUNQLENBQUM7Q0FDSjtBQTliRCxrREE4YkMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgKiBhcyBjZGsgZnJvbSAnYXdzLWNkay1saWInO1xuaW1wb3J0ICogYXMgczMgZnJvbSAnYXdzLWNkay1saWIvYXdzLXMzJztcbmltcG9ydCAqIGFzIGxhbWJkYSBmcm9tICdhd3MtY2RrLWxpYi9hd3MtbGFtYmRhJztcbmltcG9ydCAqIGFzIGxhbWJkYUV2ZW50IGZyb20gJ2F3cy1jZGstbGliL2F3cy1sYW1iZGEtZXZlbnQtc291cmNlcyc7XG5pbXBvcnQgKiBhcyBkZGIgZnJvbSAnYXdzLWNkay1saWIvYXdzLWR5bmFtb2RiJztcbmltcG9ydCAqIGFzIGlhbSBmcm9tICdhd3MtY2RrLWxpYi9hd3MtaWFtJztcbmltcG9ydCAqIGFzIHNxcyBmcm9tICdhd3MtY2RrLWxpYi9hd3Mtc3FzJztcbmltcG9ydCAqIGFzIGtpbmVzaXMgZnJvbSAnYXdzLWNkay1saWIvYXdzLWtpbmVzaXMnO1xuaW1wb3J0ICogYXMgYXRoZW5hIGZyb20gJ2F3cy1jZGstbGliL2F3cy1hdGhlbmEnO1xuaW1wb3J0ICogYXMgZ2x1ZSBmcm9tICdAYXdzLWNkay9hd3MtZ2x1ZS1hbHBoYSc7XG5pbXBvcnQgeyBOYWdTdXBwcmVzc2lvbnMgfSBmcm9tICdjZGstbmFnJ1xuXG5pbXBvcnQgeyBEeW5hbW9EQlN0cmVhbXNUb0xhbWJkYSB9IGZyb20gJ0Bhd3Mtc29sdXRpb25zLWNvbnN0cnVjdHMvYXdzLWR5bmFtb2Ric3RyZWFtcy1sYW1iZGEnO1xuaW1wb3J0IHsgS2luZXNpc1N0cmVhbXNUb0tpbmVzaXNGaXJlaG9zZVRvUzMgfSBmcm9tICdAYXdzLXNvbHV0aW9ucy1jb25zdHJ1Y3RzL2F3cy1raW5lc2lzc3RyZWFtcy1raW5lc2lzZmlyZWhvc2UtczMnO1xuXG5pbXBvcnQgKiBhcyBiYXNlIGZyb20gJy4uLy4uL2xpYi90ZW1wbGF0ZS9zdGFjay9iYXNlL2Jhc2Utc3RhY2snO1xuaW1wb3J0IHsgQXBwQ29udGV4dCB9IGZyb20gJy4uLy4uL2xpYi90ZW1wbGF0ZS9hcHAtY29udGV4dCc7XG5pbXBvcnQgeyBTdGFja0NvbmZpZyB9IGZyb20gJy4uLy4uL2xpYi90ZW1wbGF0ZS9hcHAtY29uZmlnJztcblxuXG5pbnRlcmZhY2UgTGFtYmRhQ29uZmlnIHtcbiAgICBMYW1iZGFGdW5jTmFtZTogc3RyaW5nO1xuICAgIExhbWJkYUZ1bmNNZW1vcnk6IG51bWJlcjtcbiAgICBMYW1iZGFGdW5jQ29kZTogc3RyaW5nO1xuICAgIExhbWJkYUZ1bmNIYW5kbGVyOiBzdHJpbmc7XG4gICAgTGFtYmRhRnVuY0JhdGNoOiBudW1iZXI7XG4gICAgTGFtYmRhRnVuY1dpbmRvdzogbnVtYmVyO1xuICAgIFN0cmVhbUJhdGNoU2l6ZTogc3RyaW5nO1xufVxuXG5pbnRlcmZhY2UgS2luZXNpc0NvbmZpZyB7XG4gICAgS2luZXNpc1N0cmVhbU5hbWU6IHN0cmluZztcbiAgICBLaW5lc2lzRmlyZUhvc2VOYW1lOiBzdHJpbmc7XG4gICAgS2luZXNpc0J1Y2tldE5hbWU6IHN0cmluZztcbn1cblxuaW50ZXJmYWNlIEdsdWVDb25maWcge1xuICAgIEdsdWVEYXRhYmFzZU5hbWU6IHN0cmluZztcbiAgICBHbHVlVGFibGVOYW1lOiBzdHJpbmc7XG59XG5cbmludGVyZmFjZSBBdGhlbmFDb25maWcge1xuICAgIEF0aGVhbkdyb3VwTmFtZTogc3RyaW5nO1xuICAgIEF0aGVhbkJ1Y2tldE5hbWU6IHN0cmluZztcbiAgICBBdGhlYW5RdWVyeVNlbnRpbWVudDogc3RyaW5nO1xuICAgIEF0aGVhblF1ZXJ5RW50aXRpZXM6IHN0cmluZztcbiAgICBBdGhlYW5RdWVyeVN5bnRheDogc3RyaW5nO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIFJldmlld0FuYWx5c2lzU3RhY2tDb25maWcgZXh0ZW5kcyBTdGFja0NvbmZpZyB7XG4gICAgTGFtYmRhQ29uZmlnOiBMYW1iZGFDb25maWc7XG4gICAgS2luZXNpc0NvbmZpZzogS2luZXNpc0NvbmZpZztcbiAgICBHbHVlQ29uZmlnOiBHbHVlQ29uZmlnO1xuICAgIEF0aGVuYUNvbmZpZzogQXRoZW5hQ29uZmlnO1xufVxuXG5leHBvcnQgY2xhc3MgUmV2aWV3QW5hbHlzaXNTdGFjayBleHRlbmRzIGJhc2UuQmFzZVN0YWNrIHtcblxuICAgIGNvbnN0cnVjdG9yKGFwcENvbnRleHQ6IEFwcENvbnRleHQsIHN0YWNrQ29uZmlnOiBSZXZpZXdBbmFseXNpc1N0YWNrQ29uZmlnKSB7XG4gICAgICAgIHN1cGVyKGFwcENvbnRleHQsIHN0YWNrQ29uZmlnKTtcblxuICAgICAgICBjb25zdCBkZGJDb25maWcgPSB0aGlzLmNvbW1vblByb3BzLmFwcENvbmZpZy5TdGFjay5SZXZpZXdCYWNrZW5kLkRkYkNvbmZpZztcbiAgICAgICAgY29uc3QgYmFja2VuZFRhYmxlTmFtZTogc3RyaW5nID0gZGRiQ29uZmlnLkRkYlRhYmxlTmFtZTtcbiAgICAgICAgY29uc3QgYmFja2VuZFRhYmxlUGFydGl0aW9uS2V5OiBzdHJpbmcgPSBkZGJDb25maWcuRGRiVGFibGVQYXJ0aXRpb25LZXk7XG4gICAgICAgIGNvbnN0IGJhY2tlbmRUYWJsZVNvcnRLZXk6IHN0cmluZyA9IGRkYkNvbmZpZy5EZGJUYWJsZVNvcnRLZXk7XG5cbiAgICAgICAgLy8gU3RlcCAxOiBDcmVhdGUgYW5hbHl0aWNzIGRhdGEgbGFrZSBzdG9yYWdlIChTMykgZm9yIHByb2Nlc3NlZCByZXZpZXcgZXZlbnRzLlxuICAgICAgICBjb25zdCBraW5lc2lzQnVja2V0ID0gdGhpcy5jcmVhdGVTZWN1cmVTM0J1Y2tldCh7XG4gICAgICAgICAgICBidWNrZXRJZDogJ2tpbmVzaXMtYnVja2V0JyxcbiAgICAgICAgICAgIHNlcnZlckFjY2Vzc0xvZ3NCdWNrZXQ6IHRoaXMuY3JlYXRlU2VjdXJlUzNCdWNrZXQoe2J1Y2tldElkOiAna2luZXNpcy1hY2Nlc3MnfSlcbiAgICAgICAgfSlcblxuICAgICAgICAvLyBTdGVwIDI6IFJlZ2lzdGVyIG1ldGFkYXRhIChHbHVlIGRhdGFiYXNlL3RhYmxlKSBzbyBBdGhlbmEgY2FuIHF1ZXJ5IFMzIGRhdGEuXG4gICAgICAgIGNvbnN0IGdsdWVEYXRhYmFzZSA9IG5ldyBnbHVlLkRhdGFiYXNlKHRoaXMsICdyZXZpZXctZGF0YWJhc2UnLCB7XG4gICAgICAgICAgICBkYXRhYmFzZU5hbWU6IHRoaXMud2l0aFN0YWNrTmFtZShzdGFja0NvbmZpZy5HbHVlQ29uZmlnLkdsdWVEYXRhYmFzZU5hbWUpLnRvTG93ZXJDYXNlKCksXG4gICAgICAgIH0pO1xuXG4gICAgICAgIGNvbnN0IGdsdWVUYWJsZSA9IG5ldyBnbHVlLlRhYmxlKHRoaXMsICdjb21wcmVoZW5kLXRhYmxlJywge1xuICAgICAgICAgICAgZGF0YWJhc2U6IGdsdWVEYXRhYmFzZSxcbiAgICAgICAgICAgIHRhYmxlTmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKHN0YWNrQ29uZmlnLkdsdWVDb25maWcuR2x1ZVRhYmxlTmFtZSkudG9Mb3dlckNhc2UoKSxcbiAgICAgICAgICAgIGRhdGFGb3JtYXQ6IGdsdWUuRGF0YUZvcm1hdC5QQVJRVUVULFxuICAgICAgICAgICAgYnVja2V0OiBraW5lc2lzQnVja2V0LFxuICAgICAgICAgICAgY29sdW1uczogdGhpcy5sb2FkVGFibGVTY2hlbWFDb2x1bW5zKGJhY2tlbmRUYWJsZVBhcnRpdGlvbktleSwgYmFja2VuZFRhYmxlU29ydEtleSlcbiAgICAgICAgfSk7XG5cbiAgICAgICAgLy8gU3RlcCAzOiBDcmVhdGUgc3RyZWFtIHBpcGVsaW5lOiBLaW5lc2lzIERhdGEgU3RyZWFtIC0+IEZpcmVob3NlIC0+IFMzICh3aXRoIEpTT04tPlBhcnF1ZXQgY29udmVyc2lvbikuXG4gICAgICAgIGNvbnN0IGtpbmVzaXNQaXBlbGluZSA9IHRoaXMuY3JlYXRlS2luZXNpc1BpcGVsaW5lKHN0YWNrQ29uZmlnLktpbmVzaXNDb25maWcsIGtpbmVzaXNCdWNrZXQsIGdsdWVEYXRhYmFzZSwgZ2x1ZVRhYmxlKTtcblxuICAgICAgICAvLyBTdGVwIDQ6IFN1YnNjcmliZSBhIExhbWJkYSB0byBEeW5hbW9EQiBTdHJlYW1zIGFuZCBwdXNoIGVucmljaGVkIHJlY29yZHMgdG8gS2luZXNpcy5cbiAgICAgICAgdGhpcy5jcmVhdGVEZGJUb0xhbWJkYShzdGFja0NvbmZpZy5MYW1iZGFDb25maWcsIGJhY2tlbmRUYWJsZU5hbWUsIGtpbmVzaXNQaXBlbGluZSk7XG5cbiAgICAgICAgLy8gU3RlcCA1OiBDcmVhdGUgQXRoZW5hIHdvcmtncm91cCArIHNhdmVkIHF1ZXJpZXMgZm9yIHNlbnRpbWVudC9lbnRpdGllcy9zeW50YXggYW5hbHlzaXMgdGFibGVzLlxuICAgICAgICBjb25zdCBhdGhlbmFCdWNrZXQgPSB0aGlzLmNyZWF0ZUF0aGVuYVJlc291cmNlcyhzdGFja0NvbmZpZy5BdGhlbmFDb25maWcsIGdsdWVEYXRhYmFzZSwgZ2x1ZVRhYmxlLCBiYWNrZW5kVGFibGVQYXJ0aXRpb25LZXksIGJhY2tlbmRUYWJsZVNvcnRLZXkpO1xuXG4gICAgICAgIC8vIFN0ZXAgNjogQ3JlYXRlIFF1aWNrU2lnaHQgYWNjZXNzIHJvbGUgKGRhc2hib2FyZCBjcmVhdGlvbiBpdHNlbGYgaXMgc3RpbGwgbWFudWFsKS5cbiAgICAgICAgdGhpcy5jcmVhdGVRdWlja1NpZ2h0Um9sZShbXG4gICAgICAgICAgICBraW5lc2lzQnVja2V0LCBhdGhlbmFCdWNrZXRcbiAgICAgICAgXSk7XG5cbiAgICAgICAgdGhpcy5uYWdTdXBwcmVzcygpO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlS2luZXNpc1BpcGVsaW5lKGNvbmZpZzogS2luZXNpc0NvbmZpZywga2luZXNpc0J1Y2tldDogczMuQnVja2V0LCBnbHVlRGF0YWJhc2U6IGdsdWUuRGF0YWJhc2UsIGdsdWVUYWJsZTogZ2x1ZS5UYWJsZSkge1xuICAgICAgICAvLyBSdW50aW1lIHBpcGVsaW5lOlxuICAgICAgICAvLyBhbmFseXNpcyBMYW1iZGEgd3JpdGVzIHJlY29yZHMgdG8gc3RyZWFtIC0+IEZpcmVob3NlIGJ1ZmZlcnMvY29udmVydHMgLT4gUzMgc3RvcmVzIHF1ZXJ5YWJsZSBwYXJxdWV0IGZpbGVzLlxuICAgICAgICBjb25zdCBwaXBlbGluZSA9IG5ldyBLaW5lc2lzU3RyZWFtc1RvS2luZXNpc0ZpcmVob3NlVG9TMyh0aGlzLCAnc3RyZWFtLWZpcmVob3NlLXMzJywge1xuICAgICAgICAgICAga2luZXNpc1N0cmVhbVByb3BzOiB7XG4gICAgICAgICAgICAgICAgc3RyZWFtTmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKGNvbmZpZy5LaW5lc2lzU3RyZWFtTmFtZSksXG4gICAgICAgICAgICAgICAgZW5jcnlwdGlvbjoga2luZXNpcy5TdHJlYW1FbmNyeXB0aW9uLk1BTkFHRURcbiAgICAgICAgICAgIH0sXG4gICAgICAgICAgICBraW5lc2lzRmlyZWhvc2VQcm9wczoge1xuICAgICAgICAgICAgICAgIGRlbGl2ZXJ5U3RyZWFtVHlwZTogJ0tpbmVzaXNTdHJlYW1Bc1NvdXJjZScsXG4gICAgICAgICAgICAgICAgZGVsaXZlcnlTdHJlYW1OYW1lOiB0aGlzLndpdGhTdGFja05hbWUoY29uZmlnLktpbmVzaXNGaXJlSG9zZU5hbWUpLFxuICAgICAgICAgICAgICAgIGV4dGVuZGVkUzNEZXN0aW5hdGlvbkNvbmZpZ3VyYXRpb246IHtcbiAgICAgICAgICAgICAgICAgICAgYnVja2V0QXJuOiBraW5lc2lzQnVja2V0LmJ1Y2tldEFybixcbiAgICAgICAgICAgICAgICAgICAgY29tcHJlc3Npb25Gb3JtYXQ6ICdVTkNPTVBSRVNTRUQnLFxuICAgICAgICAgICAgICAgICAgICBidWZmZXJpbmdIaW50czoge1xuICAgICAgICAgICAgICAgICAgICAgICAgc2l6ZUluTUJzOiA2NCxcbiAgICAgICAgICAgICAgICAgICAgICAgIGludGVydmFsSW5TZWNvbmRzOiA2MFxuICAgICAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgICAgICBkYXRhRm9ybWF0Q29udmVyc2lvbkNvbmZpZ3VyYXRpb246IHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGVuYWJsZWQ6IHRydWUsXG4gICAgICAgICAgICAgICAgICAgICAgICBpbnB1dEZvcm1hdENvbmZpZ3VyYXRpb246IHtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBkZXNlcmlhbGl6ZXI6IHsgIG9wZW5YSnNvblNlckRlOiB7fSB9XG4gICAgICAgICAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgICAgICAgICAgb3V0cHV0Rm9ybWF0Q29uZmlndXJhdGlvbjoge1xuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHNlcmlhbGl6ZXI6IHsgIHBhcnF1ZXRTZXJEZToge30gfVxuICAgICAgICAgICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgICAgICAgICAgICAgIHNjaGVtYUNvbmZpZ3VyYXRpb246IHtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICByZWdpb246IHRoaXMuY29tbW9uUHJvcHMuYXBwQ29uZmlnLlByb2plY3QuUmVnaW9uLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHJvbGVBcm46IHRoaXMuY3JlYXRlRmlyZUhvc2VSb2xlKCkucm9sZUFybixcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB2ZXJzaW9uSWQ6ICdMQVRFU1QnLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGRhdGFiYXNlTmFtZTogZ2x1ZURhdGFiYXNlLmRhdGFiYXNlTmFtZSxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB0YWJsZU5hbWU6IGdsdWVUYWJsZS50YWJsZU5hbWVcbiAgICAgICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAgZXhpc3RpbmdCdWNrZXRPYmo6IGtpbmVzaXNCdWNrZXQsXG4gICAgICAgIH0pO1xuXG4gICAgICAgIHRoaXMucHV0UGFyYW1ldGVyKGAke2NvbmZpZy5LaW5lc2lzU3RyZWFtTmFtZX1TdHJlYW1OYW1lYCwgcGlwZWxpbmUua2luZXNpc1N0cmVhbS5zdHJlYW1OYW1lKTtcbiAgICAgICAgdGhpcy5wdXRQYXJhbWV0ZXIoYCR7Y29uZmlnLktpbmVzaXNGaXJlSG9zZU5hbWV9SG9zZU5hbWVgLCBwaXBlbGluZS5raW5lc2lzRmlyZWhvc2UuZGVsaXZlcnlTdHJlYW1OYW1lISk7XG5cbiAgICAgICAgcmV0dXJuIHBpcGVsaW5lO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlRGRiVG9MYW1iZGEoY29uZmlnOiBMYW1iZGFDb25maWcsIGJhY2tlbmRUYWJsZU5hbWU6IHN0cmluZywga2luZXNpc1BpcGVsaW5lOiBLaW5lc2lzU3RyZWFtc1RvS2luZXNpc0ZpcmVob3NlVG9TMykge1xuICAgICAgICAvLyBMaW5rIHRvIHRoZSBleGlzdGluZyBiYWNrZW5kIHRhYmxlIHRoYXQgd2FzIGNyZWF0ZWQgaW4gUmV2aWV3QmFja2VuZFN0YWNrLlxuICAgICAgICBjb25zdCBiYWNrZW5kVGFibGVBcm4gPSB0aGlzLmdldFBhcmFtZXRlcihgJHtiYWNrZW5kVGFibGVOYW1lfVRhYmxlQXJuYCk7XG4gICAgICAgIGNvbnN0IGJhY2tlbmRUYWJsZVN0cmVhbUFybiA9IHRoaXMuZ2V0UGFyYW1ldGVyKGAke2JhY2tlbmRUYWJsZU5hbWV9VGFibGVTdHJlYW1Bcm5gKTtcbiAgICAgICAgY29uc3QgYmFja2VuZFRhYmxlID0gZGRiLlRhYmxlLmZyb21UYWJsZUF0dHJpYnV0ZXModGhpcywgJ2JhY2tlbmQtdGFibGUnLCB7XG4gICAgICAgICAgICB0YWJsZUFybjogYmFja2VuZFRhYmxlQXJuLFxuICAgICAgICAgICAgdGFibGVTdHJlYW1Bcm46IGJhY2tlbmRUYWJsZVN0cmVhbUFyblxuICAgICAgICB9KTtcblxuICAgICAgICAvLyBUaGlzIExhbWJkYSBpcyB0cmlnZ2VyZWQgYnkgRHluYW1vREIgaW5zZXJ0cyBhbmQgZW5yaWNoZXMgdGV4dCB3aXRoIENvbXByZWhlbmQgZW50aXRpZXMvc3ludGF4LlxuICAgICAgICBjb25zdCBzdHJlYW1MYW1iZGEgPSBuZXcgRHluYW1vREJTdHJlYW1zVG9MYW1iZGEodGhpcywgJ2R5bmFtb2Ric3RyZWFtcy1sYW1iZGEnLCB7XG4gICAgICAgICAgICBleGlzdGluZ1RhYmxlSW50ZXJmYWNlOiBiYWNrZW5kVGFibGUsXG4gICAgICAgICAgICBsYW1iZGFGdW5jdGlvblByb3BzOiB7XG4gICAgICAgICAgICAgICAgZnVuY3Rpb25OYW1lOiB0aGlzLndpdGhTdGFja05hbWUoY29uZmlnLkxhbWJkYUZ1bmNOYW1lKSxcbiAgICAgICAgICAgICAgICBydW50aW1lOiBsYW1iZGEuUnVudGltZS5QWVRIT05fM185LFxuICAgICAgICAgICAgICAgIGNvZGU6IGxhbWJkYS5Db2RlLmZyb21Bc3NldChjb25maWcuTGFtYmRhRnVuY0NvZGUpLFxuICAgICAgICAgICAgICAgIGhhbmRsZXI6IGNvbmZpZy5MYW1iZGFGdW5jSGFuZGxlcixcbiAgICAgICAgICAgICAgICBtZW1vcnlTaXplOiBjb25maWcuTGFtYmRhRnVuY01lbW9yeSxcbiAgICAgICAgICAgICAgICBlbnZpcm9ubWVudDoge1xuICAgICAgICAgICAgICAgICAgICBTVFJFQU1fTkFNRToga2luZXNpc1BpcGVsaW5lLmtpbmVzaXNTdHJlYW0uc3RyZWFtTmFtZSxcbiAgICAgICAgICAgICAgICAgICAgU1RSRUFNX0JBVENIX1NJWkU6IGNvbmZpZy5TdHJlYW1CYXRjaFNpemVcbiAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgIGRlYWRMZXR0ZXJRdWV1ZTogbmV3IHNxcy5RdWV1ZSh0aGlzLCAnc3RyZWFtLWxhbWJkYS1kbHEnLCB7ZW5jcnlwdGlvbjogc3FzLlF1ZXVlRW5jcnlwdGlvbi5LTVNfTUFOQUdFRH0pLFxuICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIGR5bmFtb0V2ZW50U291cmNlUHJvcHM6IHtcbiAgICAgICAgICAgICAgICBzdGFydGluZ1Bvc2l0aW9uOiBsYW1iZGEuU3RhcnRpbmdQb3NpdGlvbi5MQVRFU1QsXG4gICAgICAgICAgICAgICAgYmF0Y2hTaXplOiBjb25maWcuTGFtYmRhRnVuY0JhdGNoLFxuICAgICAgICAgICAgICAgIG1heEJhdGNoaW5nV2luZG93OiBjZGsuRHVyYXRpb24ubWludXRlcyhjb25maWcuTGFtYmRhRnVuY1dpbmRvdyksXG4gICAgICAgICAgICAgICAgb25GYWlsdXJlOiBuZXcgbGFtYmRhRXZlbnQuU3FzRGxxKG5ldyBzcXMuUXVldWUodGhpcywgJ3Nxcy1kbHEnLCB7ZW5jcnlwdGlvbjogc3FzLlF1ZXVlRW5jcnlwdGlvbi5LTVNfTUFOQUdFRH0pKSxcbiAgICAgICAgICAgIH1cbiAgICAgICAgfSk7XG4gICAgICAgIGtpbmVzaXNQaXBlbGluZS5raW5lc2lzU3RyZWFtLmdyYW50V3JpdGUoc3RyZWFtTGFtYmRhLmxhbWJkYUZ1bmN0aW9uKTtcbiAgICAgICAgLy8gUGVybWlzc2lvbiBmb3IgQ29tcHJlaGVuZCBiYXRjaCBBUElzIHVzZWQgaW4gY29kZXMvbGFtYmRhL3Jldmlldy1hbmFseXNpcy9zcmMvaGFuZGxlci5weS5cbiAgICAgICAgc3RyZWFtTGFtYmRhLmxhbWJkYUZ1bmN0aW9uLnJvbGU/LmFkZFRvUHJpbmNpcGFsUG9saWN5KG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgICAgIHJlc291cmNlczogWycqJ10sXG4gICAgICAgICAgICBhY3Rpb25zOiBbJ2NvbXByZWhlbmQ6QmF0Y2hEZXRlY3RFbnRpdGllcycsICdjb21wcmVoZW5kOkJhdGNoRGV0ZWN0U3ludGF4J10sXG4gICAgICAgIH0pKTtcblxuICAgICAgICB0aGlzLnB1dFBhcmFtZXRlcihgJHtjb25maWcuTGFtYmRhRnVuY05hbWV9RnVuY3Rpb25Bcm5gLCBzdHJlYW1MYW1iZGEubGFtYmRhRnVuY3Rpb24uZnVuY3Rpb25Bcm4pO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlQXRoZW5hUmVzb3VyY2VzKGNvZmlnOiBBdGhlbmFDb25maWcsIGdsdWVEYXRhYmFzZTogZ2x1ZS5EYXRhYmFzZSwgZ2x1ZVRhYmxlOiBnbHVlLlRhYmxlLCBiYWNrZW5kVGFibGVQYXJ0aXRpb25LZXk6IHN0cmluZywgYmFja2VuZFRhYmxlU29ydEtleTogc3RyaW5nKTogczMuQnVja2V0IHtcbiAgICAgICAgLy8gQXRoZW5hIHF1ZXJ5IHJlc3VsdHMgYXJlIHdyaXR0ZW4gdG8gYSBzZXBhcmF0ZSBTMyBidWNrZXQuXG4gICAgICAgIGNvbnN0IGF0aGVuYUJ1Y2tldCA9IHRoaXMuY3JlYXRlU2VjdXJlUzNCdWNrZXQoe1xuICAgICAgICAgICAgYnVja2V0SWQ6ICdhdGhlbmEtYnVja2V0JyxcbiAgICAgICAgICAgIHNlcnZlckFjY2Vzc0xvZ3NCdWNrZXQ6IHRoaXMuY3JlYXRlU2VjdXJlUzNCdWNrZXQoe2J1Y2tldElkOiAnYXRoZW5hLWFjY2Vzcyd9KVxuICAgICAgICB9KTtcblxuICAgICAgICBjb25zdCBhdGhlbmFXb3JrR3JvdXAgPSBuZXcgYXRoZW5hLkNmbldvcmtHcm91cCh0aGlzLCAnYXRoZW5hLXdnJywge1xuICAgICAgICAgICAgbmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKGNvZmlnLkF0aGVhbkdyb3VwTmFtZSkudG9Mb3dlckNhc2UoKSxcbiAgICAgICAgICAgIHdvcmtHcm91cENvbmZpZ3VyYXRpb246IHtcbiAgICAgICAgICAgICAgICByZXN1bHRDb25maWd1cmF0aW9uOiB7XG4gICAgICAgICAgICAgICAgICAgIG91dHB1dExvY2F0aW9uOiBgczM6Ly8ke2F0aGVuYUJ1Y2tldC5idWNrZXROYW1lfS9xdWVyeS9gXG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICB9KTtcblxuICAgICAgICAvLyBQcmUtY3JlYXRlIHJldXNhYmxlIG5hbWVkIHF1ZXJpZXMgc28gZGVtby9yZXBvcnQgdXNlcnMgY2FuIHJ1biBhbmFseXRpY3MgaW1tZWRpYXRlbHkuXG4gICAgICAgIHRoaXMuY3JlYXRlQXRoZW5hUXVlcmllc1NlbnRpbWVudChjb2ZpZywgYXRoZW5hV29ya0dyb3VwLCBnbHVlRGF0YWJhc2UsIGdsdWVUYWJsZSwgYmFja2VuZFRhYmxlUGFydGl0aW9uS2V5LCBiYWNrZW5kVGFibGVTb3J0S2V5KTtcbiAgICAgICAgdGhpcy5jcmVhdGVBdGhlbmFRdWVyaWVzRW50aXRpZXMoY29maWcsIGF0aGVuYVdvcmtHcm91cCwgZ2x1ZURhdGFiYXNlLCBnbHVlVGFibGUsIGJhY2tlbmRUYWJsZVBhcnRpdGlvbktleSwgYmFja2VuZFRhYmxlU29ydEtleSk7XG4gICAgICAgIHRoaXMuY3JlYXRlQXRoZW5hUXVlcmllc1N5bnRheChjb2ZpZywgYXRoZW5hV29ya0dyb3VwLCBnbHVlRGF0YWJhc2UsIGdsdWVUYWJsZSwgYmFja2VuZFRhYmxlUGFydGl0aW9uS2V5LCBiYWNrZW5kVGFibGVTb3J0S2V5KTtcblxuICAgICAgICByZXR1cm4gYXRoZW5hQnVja2V0O1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlUXVpY2tTaWdodFJvbGUoYnVja2V0TGlzdDogczMuQnVja2V0W10pIHtcbiAgICAgICAgY29uc3QgcXVpY2tzaWdodFJvbGUgPSBuZXcgaWFtLlJvbGUodGhpcywgJ3F1aWNrc2lnaHQtcm9sZScsIHtcbiAgICAgICAgICAgIGFzc3VtZWRCeTogbmV3IGlhbS5TZXJ2aWNlUHJpbmNpcGFsKCdxdWlja3NpZ2h0LmFtYXpvbmF3cy5jb20nKSxcbiAgICAgICAgfSk7XG4gICAgICAgIHRoaXMuZXhwb3J0T3V0cHV0KCdRdWlja1NpZ2h0Um9sZScsIHF1aWNrc2lnaHRSb2xlLnJvbGVOYW1lKTtcblxuICAgICAgICBxdWlja3NpZ2h0Um9sZS5hZGRUb1ByaW5jaXBhbFBvbGljeShuZXcgaWFtLlBvbGljeVN0YXRlbWVudCh7XG4gICAgICAgICAgICBhY3Rpb25zOiBbXG4gICAgICAgICAgICAgICAgJ2lhbTpMaXN0KicsXG4gICAgICAgICAgICBdLFxuICAgICAgICAgICAgcmVzb3VyY2VzOiBbXG4gICAgICAgICAgICAgICAgJyonXG4gICAgICAgICAgICBdLFxuICAgICAgICB9KSk7XG4gICAgICAgIHF1aWNrc2lnaHRSb2xlLmFkZFRvUHJpbmNpcGFsUG9saWN5KG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgICAgIGFjdGlvbnM6IFtcbiAgICAgICAgICAgICAgICAnczM6TGlzdEFsbE15QnVja2V0cycsXG4gICAgICAgICAgICBdLFxuICAgICAgICAgICAgcmVzb3VyY2VzOiBbXG4gICAgICAgICAgICAgICAgJ2Fybjphd3M6czM6OjoqJ1xuICAgICAgICAgICAgXSxcbiAgICAgICAgfSkpO1xuICAgICAgICBxdWlja3NpZ2h0Um9sZS5hZGRUb1ByaW5jaXBhbFBvbGljeShuZXcgaWFtLlBvbGljeVN0YXRlbWVudCh7XG4gICAgICAgICAgICBhY3Rpb25zOiBbXG4gICAgICAgICAgICAgICAgJ3MzOkxpc3RCdWNrZXQnLFxuICAgICAgICAgICAgICAgICdzMzpMaXN0QnVja2V0TXVsdGlwYXJ0VXBsb2FkcycsXG4gICAgICAgICAgICAgICAgJ3MzOkdldEJ1Y2tldExvY2F0aW9uJyxcbiAgICAgICAgICAgIF0sXG4gICAgICAgICAgICByZXNvdXJjZXM6IGJ1Y2tldExpc3QubWFwKGJ1Y2tldCA9PiBidWNrZXQuYnVja2V0QXJuKVxuICAgICAgICB9KSk7XG4gICAgICAgIHF1aWNrc2lnaHRSb2xlLmFkZFRvUHJpbmNpcGFsUG9saWN5KG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgICAgIGFjdGlvbnM6IFtcbiAgICAgICAgICAgICAgICAnczM6R2V0T2JqZWN0JyxcbiAgICAgICAgICAgICAgICAnczM6R2V0T2JqZWN0VmVyc2lvbicsXG4gICAgICAgICAgICAgICAgJ3MzOlB1dE9iamVjdCcsXG4gICAgICAgICAgICAgICAgJ3MzOkFib3J0TXVsdGlwYXJ0VXBsb2FkJyxcbiAgICAgICAgICAgICAgICAnczM6TGlzdE11bHRpcGFydFVwbG9hZFBhcnRzJyxcbiAgICAgICAgICAgIF0sXG4gICAgICAgICAgICByZXNvdXJjZXM6IGJ1Y2tldExpc3QubWFwKGJ1Y2tldCA9PiBidWNrZXQuYnVja2V0QXJuICsgJy8qJylcbiAgICAgICAgfSkpO1xuICAgICAgICBxdWlja3NpZ2h0Um9sZS5hZGRNYW5hZ2VkUG9saWN5KGlhbS5NYW5hZ2VkUG9saWN5LmZyb21NYW5hZ2VkUG9saWN5QXJuKHRoaXMsICdBV1NRdWlja3NpZ2h0QXRoZW5hQWNjZXNzJywgJ2Fybjphd3M6aWFtOjphd3M6cG9saWN5L3NlcnZpY2Utcm9sZS9BV1NRdWlja3NpZ2h0QXRoZW5hQWNjZXNzJykpO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlRmlyZUhvc2VSb2xlKCk6IGlhbS5Sb2xlIHtcbiAgICAgICAgY29uc3QgaG9zZVJvbGUgPSBuZXcgaWFtLlJvbGUodGhpcywgJ2hvc3Qtcm9sZScsIHtcbiAgICAgICAgICAgIGFzc3VtZWRCeTogbmV3IGlhbS5TZXJ2aWNlUHJpbmNpcGFsKCdmaXJlaG9zZS5hbWF6b25hd3MuY29tJyksXG4gICAgICAgIH0pO1xuICAgICAgICBob3NlUm9sZS5hZGRNYW5hZ2VkUG9saWN5KHsgbWFuYWdlZFBvbGljeUFybjogJ2Fybjphd3M6aWFtOjphd3M6cG9saWN5L3NlcnZpY2Utcm9sZS9BV1NHbHVlU2VydmljZVJvbGUnIH0pO1xuICAgICAgICBob3NlUm9sZS5hZGRNYW5hZ2VkUG9saWN5KHsgbWFuYWdlZFBvbGljeUFybjogJ2Fybjphd3M6aWFtOjphd3M6cG9saWN5L0FXU0xhbWJkYV9GdWxsQWNjZXNzJyB9KTtcbiAgICAgICAgaG9zZVJvbGUuYWRkTWFuYWdlZFBvbGljeSh7IG1hbmFnZWRQb2xpY3lBcm46ICdhcm46YXdzOmlhbTo6YXdzOnBvbGljeS9BbWF6b25LaW5lc2lzRnVsbEFjY2VzcycgfSk7XG4gICAgICAgIGhvc2VSb2xlLmFkZFRvUG9saWN5KG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgICAgIHJlc291cmNlczogWycqJ10sXG4gICAgICAgICAgICBhY3Rpb25zOiBbJ2ttczoqJ10sXG4gICAgICAgIH0pKTtcbiAgICAgICAgaG9zZVJvbGUuYWRkVG9Qb2xpY3kobmV3IGlhbS5Qb2xpY3lTdGF0ZW1lbnQoe1xuICAgICAgICAgICAgcmVzb3VyY2VzOiBbJyonXSxcbiAgICAgICAgICAgIGFjdGlvbnM6IFsnbG9nczoqJ10sXG4gICAgICAgIH0pKTtcbiAgICAgICAgaG9zZVJvbGUuYWRkVG9Qb2xpY3kobmV3IGlhbS5Qb2xpY3lTdGF0ZW1lbnQoe1xuICAgICAgICAgICAgcmVzb3VyY2VzOiBbJyonXSxcbiAgICAgICAgICAgIGFjdGlvbnM6IFsnczM6KiddLFxuICAgICAgICB9KSk7XG5cbiAgICAgICAgcmV0dXJuIGhvc2VSb2xlO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlQXRoZW5hUXVlcmllc1NlbnRpbWVudChjb25maWc6IEF0aGVuYUNvbmZpZywgYXRoZW5hV29ya0dyb3VwOiBhdGhlbmEuQ2ZuV29ya0dyb3VwLCBnbHVlRGF0YWJhc2U6IGdsdWUuRGF0YWJhc2UsIGdsdWVUYWJsZTogZ2x1ZS5UYWJsZSwgYmFja2VuZFRhYmxlUGFydGl0aW9uS2V5OiBzdHJpbmcsIGJhY2tlbmRUYWJsZVNvcnRLZXk6IHN0cmluZykge1xuICAgICAgICBjb25zdCBkYXRhYmFzZVRhYmxlTmFtZSA9IGBcIiR7Z2x1ZURhdGFiYXNlLmRhdGFiYXNlTmFtZX1cIi5cIiR7Z2x1ZVRhYmxlLnRhYmxlTmFtZX1cImA7XG4gICAgICAgIFxuICAgICAgICBjb25zdCBzZW50aW1lbnRUYWJsZU5hbWUgPSBjb25maWcuQXRoZWFuUXVlcnlTZW50aW1lbnQ7XG4gICAgICAgIGNvbnN0IGF0aGVuYVF1ZXJ5U2VudGltZW50ID0gbmV3IGF0aGVuYS5DZm5OYW1lZFF1ZXJ5KHRoaXMsIGBjcmVhdGUtJHtzZW50aW1lbnRUYWJsZU5hbWV9YCwge1xuICAgICAgICAgICAgbmFtZTogYGNyZWF0ZS0ke3NlbnRpbWVudFRhYmxlTmFtZX1gLFxuICAgICAgICAgICAgd29ya0dyb3VwOiBhdGhlbmFXb3JrR3JvdXAubmFtZSxcbiAgICAgICAgICAgIGRhdGFiYXNlOiBnbHVlRGF0YWJhc2UuZGF0YWJhc2VOYW1lLFxuICAgICAgICAgICAgcXVlcnlTdHJpbmc6IGBDUkVBVEUgVEFCTEUgXCIke3NlbnRpbWVudFRhYmxlTmFtZX1cIiBBU1xuICAgICAgICAgICAgICAgIFNFTEVDVCAke2JhY2tlbmRUYWJsZVBhcnRpdGlvbktleX0sICR7YmFja2VuZFRhYmxlU29ydEtleX0sIHRpbWVzdGFtcCxcbiAgICAgICAgICAgICAgICBzZW50aW1lbnQuc2VudGltZW50IGFzIHNlbnRpbWVudCxcbiAgICAgICAgICAgICAgICBzZW50aW1lbnQuc2VudGltZW50c2NvcmUubWl4ZWQgQVMgbWl4ZWQsXG4gICAgICAgICAgICAgICAgc2VudGltZW50LnNlbnRpbWVudHNjb3JlLm5lZ2F0aXZlIEFTIG5lZ2F0aXZlLFxuICAgICAgICAgICAgICAgIHNlbnRpbWVudC5zZW50aW1lbnRzY29yZS5uZXV0cmFsIEFTIG5ldXRyYWwsXG4gICAgICAgICAgICAgICAgc2VudGltZW50LnNlbnRpbWVudHNjb3JlLnBvc2l0aXZlIEFTIHBvc2l0aXZlXG4gICAgICAgICAgICAgICAgRlJPTSAke2RhdGFiYXNlVGFibGVOYW1lfTtgXG4gICAgICAgIH0pO1xuICAgICAgICBhdGhlbmFRdWVyeVNlbnRpbWVudC5hZGREZXBlbmRzT24oYXRoZW5hV29ya0dyb3VwKTtcblxuICAgICAgICBjb25zdCBhdGhlbmFRdWVyeVNlbnRpbWVudEdyb3VwYnkgPSBuZXcgYXRoZW5hLkNmbk5hbWVkUXVlcnkodGhpcywgYGdyb3VwLWJ5LSR7c2VudGltZW50VGFibGVOYW1lfWAsIHtcbiAgICAgICAgICAgIG5hbWU6IGBncm91cC1ieS0ke3NlbnRpbWVudFRhYmxlTmFtZX1gLFxuICAgICAgICAgICAgd29ya0dyb3VwOiBhdGhlbmFXb3JrR3JvdXAubmFtZSxcbiAgICAgICAgICAgIGRhdGFiYXNlOiBnbHVlRGF0YWJhc2UuZGF0YWJhc2VOYW1lLFxuICAgICAgICAgICAgcXVlcnlTdHJpbmc6IGBTRUxFQ1Qgc2VudGltZW50LCBjb3VudCgke2JhY2tlbmRUYWJsZVNvcnRLZXl9KSBhcyBudW1iZXIgXG4gICAgICAgICAgICAgICAgRlJPTSAke3NlbnRpbWVudFRhYmxlTmFtZX07YFxuICAgICAgICB9KTtcbiAgICAgICAgYXRoZW5hUXVlcnlTZW50aW1lbnRHcm91cGJ5LmFkZERlcGVuZHNPbihhdGhlbmFXb3JrR3JvdXApO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlQXRoZW5hUXVlcmllc0VudGl0aWVzKGNvbmZpZzogQXRoZW5hQ29uZmlnLCBhdGhlbmFXb3JrR3JvdXA6IGF0aGVuYS5DZm5Xb3JrR3JvdXAsIGdsdWVEYXRhYmFzZTogZ2x1ZS5EYXRhYmFzZSwgZ2x1ZVRhYmxlOiBnbHVlLlRhYmxlLCBiYWNrZW5kVGFibGVQYXJ0aXRpb25LZXk6IHN0cmluZywgYmFja2VuZFRhYmxlU29ydEtleTogc3RyaW5nKSB7XG4gICAgICAgIGNvbnN0IGRhdGFiYXNlVGFibGVOYW1lID0gYFwiJHtnbHVlRGF0YWJhc2UuZGF0YWJhc2VOYW1lfVwiLlwiJHtnbHVlVGFibGUudGFibGVOYW1lfVwiYDtcbiAgICAgICAgXG4gICAgICAgIGNvbnN0IGVudGl0aWVzVGFibGVOYW1lID0gY29uZmlnLkF0aGVhblF1ZXJ5RW50aXRpZXM7XG4gICAgICAgIGNvbnN0IGVudGl0aWVzVGVtcFRhYmxlTmFtZSA9IGB0ZW1wLSR7ZW50aXRpZXNUYWJsZU5hbWV9YFxuICAgICAgICBjb25zdCBhdGhlbmFRdWVyeUVudGl0aWVzVGVtcCA9IG5ldyBhdGhlbmEuQ2ZuTmFtZWRRdWVyeSh0aGlzLCBgY3JlYXRlLSR7ZW50aXRpZXNUZW1wVGFibGVOYW1lfWAsIHtcbiAgICAgICAgICAgIG5hbWU6IGBjcmVhdGUtJHtlbnRpdGllc1RlbXBUYWJsZU5hbWV9YCxcbiAgICAgICAgICAgIHdvcmtHcm91cDogYXRoZW5hV29ya0dyb3VwLm5hbWUsXG4gICAgICAgICAgICBkYXRhYmFzZTogZ2x1ZURhdGFiYXNlLmRhdGFiYXNlTmFtZSxcbiAgICAgICAgICAgIHF1ZXJ5U3RyaW5nOiBgQ1JFQVRFIFRBQkxFIFwiJHtlbnRpdGllc1RlbXBUYWJsZU5hbWV9XCIgQVNcbiAgICAgICAgICAgICAgICBTRUxFQ1QgJHtiYWNrZW5kVGFibGVQYXJ0aXRpb25LZXl9LCAke2JhY2tlbmRUYWJsZVNvcnRLZXl9LCBzZW50aW1lbnQuc2VudGltZW50IGFzIHNlbnRpbWVudCwgbmVzdGVkIEZST00gJHtkYXRhYmFzZVRhYmxlTmFtZX1cbiAgICAgICAgICAgICAgICBDUk9TUyBKT0lOIFVOTkVTVChlbnRpdGllcykgYXMgdChuZXN0ZWQpO2BcbiAgICAgICAgfSk7XG4gICAgICAgIGF0aGVuYVF1ZXJ5RW50aXRpZXNUZW1wLmFkZERlcGVuZHNPbihhdGhlbmFXb3JrR3JvdXApO1xuXG4gICAgICAgIGNvbnN0IGF0aGVuYVF1ZXJ5RW50aXRpZXMgPSBuZXcgYXRoZW5hLkNmbk5hbWVkUXVlcnkodGhpcywgYGNyZWF0ZS0ke2VudGl0aWVzVGFibGVOYW1lfWAsIHtcbiAgICAgICAgICAgIG5hbWU6IGBjcmVhdGUtJHtlbnRpdGllc1RhYmxlTmFtZX1gLFxuICAgICAgICAgICAgd29ya0dyb3VwOiBhdGhlbmFXb3JrR3JvdXAubmFtZSxcbiAgICAgICAgICAgIGRhdGFiYXNlOiBnbHVlRGF0YWJhc2UuZGF0YWJhc2VOYW1lLFxuICAgICAgICAgICAgcXVlcnlTdHJpbmc6IGBDUkVBVEUgVEFCTEUgXCIke2VudGl0aWVzVGFibGVOYW1lfVwiIEFTXG4gICAgICAgICAgICAgICAgU0VMRUNUICR7YmFja2VuZFRhYmxlUGFydGl0aW9uS2V5fSwgJHtiYWNrZW5kVGFibGVTb3J0S2V5fSwgc2VudGltZW50LFxuICAgICAgICAgICAgICAgIG5lc3RlZC5iZWdpbm9mZnNldCBBUyBiZWdpbm9mZnNldCxcbiAgICAgICAgICAgICAgICBuZXN0ZWQuZW5kb2Zmc2V0IEFTIGVuZG9mZnNldCxcbiAgICAgICAgICAgICAgICBuZXN0ZWQudGV4dCBBUyB0ZXh0LFxuICAgICAgICAgICAgICAgIG5lc3RlZC5zY29yZSBBUyBzY29yZSxcbiAgICAgICAgICAgICAgICBuZXN0ZWQudHlwZSBBUyBjYXRlZ29yeVxuICAgICAgICAgICAgICAgIEZST00gXCIke2VudGl0aWVzVGVtcFRhYmxlTmFtZX1cIjtgXG4gICAgICAgIH0pO1xuICAgICAgICBhdGhlbmFRdWVyeUVudGl0aWVzLmFkZERlcGVuZHNPbihhdGhlbmFXb3JrR3JvdXApO1xuICAgICAgICBhdGhlbmFRdWVyeUVudGl0aWVzLmFkZERlcGVuZHNPbihhdGhlbmFRdWVyeUVudGl0aWVzVGVtcCk7XG4gICAgfVxuXG4gICAgcHJpdmF0ZSBjcmVhdGVBdGhlbmFRdWVyaWVzU3ludGF4KGNvbmZpZzogQXRoZW5hQ29uZmlnLCBhdGhlbmFXb3JrR3JvdXA6IGF0aGVuYS5DZm5Xb3JrR3JvdXAsIGdsdWVEYXRhYmFzZTogZ2x1ZS5EYXRhYmFzZSwgZ2x1ZVRhYmxlOiBnbHVlLlRhYmxlLCBiYWNrZW5kVGFibGVQYXJ0aXRpb25LZXk6IHN0cmluZywgYmFja2VuZFRhYmxlU29ydEtleTogc3RyaW5nKSB7XG4gICAgICAgIGNvbnN0IGRhdGFiYXNlVGFibGVOYW1lID0gYFwiJHtnbHVlRGF0YWJhc2UuZGF0YWJhc2VOYW1lfVwiLlwiJHtnbHVlVGFibGUudGFibGVOYW1lfVwiYDtcbiAgICAgICAgXG4gICAgICAgIGNvbnN0IHN5bnRheFRhYmxlTmFtZSA9IGNvbmZpZy5BdGhlYW5RdWVyeVN5bnRheFxuICAgICAgICBjb25zdCBzeW50YXhUZW1wVGFibGVOYW1lID0gYHRlbXAtJHtzeW50YXhUYWJsZU5hbWV9YFxuICAgICAgICBjb25zdCBhdGhlbmFRdWVyeVN5bnRheFRlbXAgPSBuZXcgYXRoZW5hLkNmbk5hbWVkUXVlcnkodGhpcywgYGNyZWF0ZS0ke3N5bnRheFRlbXBUYWJsZU5hbWV9YCwge1xuICAgICAgICAgICAgbmFtZTogYGNyZWF0ZS0ke3N5bnRheFRlbXBUYWJsZU5hbWV9YCxcbiAgICAgICAgICAgIHdvcmtHcm91cDogYXRoZW5hV29ya0dyb3VwLm5hbWUsXG4gICAgICAgICAgICBkYXRhYmFzZTogZ2x1ZURhdGFiYXNlLmRhdGFiYXNlTmFtZSxcbiAgICAgICAgICAgIHF1ZXJ5U3RyaW5nOiBgQ1JFQVRFIFRBQkxFIFwiJHtzeW50YXhUZW1wVGFibGVOYW1lfVwiIEFTXG4gICAgICAgICAgICAgICAgU0VMRUNUICR7YmFja2VuZFRhYmxlUGFydGl0aW9uS2V5fSwgJHtiYWNrZW5kVGFibGVTb3J0S2V5fSwgc2VudGltZW50LnNlbnRpbWVudCBhcyBzZW50aW1lbnQsIG5lc3RlZCBGUk9NICR7ZGF0YWJhc2VUYWJsZU5hbWV9XG4gICAgICAgICAgICAgICAgQ1JPU1MgSk9JTiBVTk5FU1Qoc3ludGF4KSBhcyB0KG5lc3RlZCk7YFxuICAgICAgICB9KTtcbiAgICAgICAgYXRoZW5hUXVlcnlTeW50YXhUZW1wLmFkZERlcGVuZHNPbihhdGhlbmFXb3JrR3JvdXApO1xuXG4gICAgICAgIGNvbnN0IGF0aGVuYVF1ZXJ5U3ludGF4ID0gbmV3IGF0aGVuYS5DZm5OYW1lZFF1ZXJ5KHRoaXMsIGBjcmVhdGUtJHtzeW50YXhUYWJsZU5hbWV9YCwge1xuICAgICAgICAgICAgbmFtZTogYGNyZWF0ZS0ke3N5bnRheFRhYmxlTmFtZX1gLFxuICAgICAgICAgICAgd29ya0dyb3VwOiBhdGhlbmFXb3JrR3JvdXAubmFtZSxcbiAgICAgICAgICAgIGRhdGFiYXNlOiBnbHVlRGF0YWJhc2UuZGF0YWJhc2VOYW1lLFxuICAgICAgICAgICAgcXVlcnlTdHJpbmc6IGBDUkVBVEUgVEFCTEUgXCIke3N5bnRheFRhYmxlTmFtZX1cIiBBU1xuICAgICAgICAgICAgICAgIFNFTEVDVCAke2JhY2tlbmRUYWJsZVBhcnRpdGlvbktleX0sICR7YmFja2VuZFRhYmxlU29ydEtleX0sIHNlbnRpbWVudCxcbiAgICAgICAgICAgICAgICBuZXN0ZWQuYmVnaW5vZmZzZXQgQVMgYmVnaW5vZmZzZXQsXG4gICAgICAgICAgICAgICAgbmVzdGVkLmVuZG9mZnNldCBBUyBlbmRvZmZzZXQsXG4gICAgICAgICAgICAgICAgbmVzdGVkLnRleHQgQVMgdGV4dCxcbiAgICAgICAgICAgICAgICBuZXN0ZWQucGFydG9mc3BlZWNoLnNjb3JlIEFTIHNjb3JlLFxuICAgICAgICAgICAgICAgIG5lc3RlZC5wYXJ0b2ZzcGVlY2gudGFnIEFTIHRhZ1xuICAgICAgICAgICAgICAgIEZST00gXCIke3N5bnRheFRlbXBUYWJsZU5hbWV9XCJcbiAgICAgICAgICAgICAgICBXSEVSRSBuZXN0ZWQucGFydG9mc3BlZWNoLnRhZyA9ICdBREonIE9SIG5lc3RlZC5wYXJ0b2ZzcGVlY2gudGFnID0gJ0FEVic7YFxuICAgICAgICB9KTtcbiAgICAgICAgYXRoZW5hUXVlcnlTeW50YXguYWRkRGVwZW5kc09uKGF0aGVuYVdvcmtHcm91cCk7XG4gICAgICAgIGF0aGVuYVF1ZXJ5U3ludGF4LmFkZERlcGVuZHNPbihhdGhlbmFRdWVyeVN5bnRheFRlbXApO1xuICAgIH1cblxuICAgIHByaXZhdGUgbG9hZFRhYmxlU2NoZW1hQ29sdW1ucyhwYXJ0aXRpb25LZXk6IHN0cmluZywgc29ydEtleTogc3RyaW5nKTogZ2x1ZS5Db2x1bW5bXSB7XG4gICAgICAgIHJldHVybiBbXG4gICAgICAgICAgICB7XG4gICAgICAgICAgICAgICAgbmFtZTogcGFydGl0aW9uS2V5LFxuICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLlNUUklORyxcbiAgICAgICAgICAgIH0sIHtcbiAgICAgICAgICAgICAgICBuYW1lOiBzb3J0S2V5LFxuICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLlNUUklORyxcbiAgICAgICAgICAgIH0sIHtcbiAgICAgICAgICAgICAgICBuYW1lOiAnVGltZXN0YW1wJyxcbiAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5USU1FU1RBTVAsXG4gICAgICAgICAgICB9LCB7XG4gICAgICAgICAgICAgICAgbmFtZTogJ1JldmlldycsXG4gICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuU1RSSU5HLFxuICAgICAgICAgICAgfSwge1xuICAgICAgICAgICAgICAgIG5hbWU6ICdTZW50aW1lbnQnLFxuICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLnN0cnVjdChbXG4gICAgICAgICAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdTZW50aW1lbnQnLFxuICAgICAgICAgICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuU1RSSU5HLFxuICAgICAgICAgICAgICAgICAgICB9LCB7XG4gICAgICAgICAgICAgICAgICAgICAgICBuYW1lOiAnU2VudGltZW50U2NvcmUnLFxuICAgICAgICAgICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuc3RydWN0KFtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB7XG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdNaXhlZCcsXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLkRPVUJMRSxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ05lZ2F0aXZlJyxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuRE9VQkxFLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBuYW1lOiAnTmV1dHJhbCcsXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLkRPVUJMRSxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ1Bvc2l0aXZlJyxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuRE9VQkxFLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgICAgIF0pXG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICBdKSxcbiAgICAgICAgICAgIH0sIHtcbiAgICAgICAgICAgICAgICBuYW1lOiAnRW50aXRpZXMnLFxuICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLmFycmF5KGdsdWUuU2NoZW1hLnN0cnVjdChbXG4gICAgICAgICAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdTY29yZScsXG4gICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5ET1VCTEUsXG4gICAgICAgICAgICAgICAgICAgIH0sIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdUeXBlJyxcbiAgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLlNUUklOR1xuICAgICAgICAgICAgICAgICAgICB9LCB7XG4gICAgICAgICAgICAgICAgICAgICAgICBuYW1lOiAnVGV4dCcsXG4gICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5TVFJJTkdcbiAgICAgICAgICAgICAgICAgICAgfSwge1xuICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ0JlZ2luT2Zmc2V0JyxcbiAgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLklOVEVHRVJcbiAgICAgICAgICAgICAgICAgICAgfSwge1xuICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ0VuZE9mZnNldCcsXG4gICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5JTlRFR0VSXG4gICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgXSkpXG4gICAgICAgICAgICB9LCB7XG4gICAgICAgICAgICAgICAgbmFtZTogJ1N5bnRheCcsXG4gICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuYXJyYXkoZ2x1ZS5TY2hlbWEuc3RydWN0KFtcbiAgICAgICAgICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ1Rva2VuSWQnLFxuICAgICAgICAgICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuSU5URUdFUlxuICAgICAgICAgICAgICAgICAgICB9LCB7XG4gICAgICAgICAgICAgICAgICAgICAgICBuYW1lOiAnVGV4dCcsXG4gICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5TVFJJTkdcbiAgICAgICAgICAgICAgICAgICAgfSwge1xuICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ0JlZ2luT2Zmc2V0JyxcbiAgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLklOVEVHRVJcbiAgICAgICAgICAgICAgICAgICAgfSwge1xuICAgICAgICAgICAgICAgICAgICAgICAgbmFtZTogJ0VuZE9mZnNldCcsXG4gICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5JTlRFR0VSXG4gICAgICAgICAgICAgICAgICAgIH0sIHtcbiAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdQYXJ0T2ZTcGVlY2gnLFxuICAgICAgICAgICAgICAgICAgICAgICAgdHlwZTogZ2x1ZS5TY2hlbWEuc3RydWN0KFtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB7XG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdTY29yZScsXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6IGdsdWUuU2NoZW1hLkRPVUJMRSxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9LCB7XG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5hbWU6ICdUYWcnLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiBnbHVlLlNjaGVtYS5TVFJJTkdcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgICAgICBdKVxuICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgXSkpXG4gICAgICAgICAgICB9XG4gICAgICAgIF07XG4gICAgfVxuXG4gICAgcHJpdmF0ZSBuYWdTdXBwcmVzcygpIHtcbiAgICAgICAgTmFnU3VwcHJlc3Npb25zLmFkZFN0YWNrU3VwcHJlc3Npb25zKHRoaXMsIFtcbiAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICBpZDogJ0F3c1NvbHV0aW9ucy1TMScsXG4gICAgICAgICAgICAgICAgcmVhc29uOiAnRGVtb25zdHJhdGUgYSBzdGFjayBsZXZlbCBzdXBwcmVzc2lvbi4nXG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgIGlkOiAnQXdzU29sdXRpb25zLVMyJyxcbiAgICAgICAgICAgICAgICByZWFzb246ICdEZW1vbnN0cmF0ZSBhIHN0YWNrIGxldmVsIHN1cHByZXNzaW9uLidcbiAgICAgICAgICAgIH0sXG4gICAgICAgICAgICB7XG4gICAgICAgICAgICAgICAgaWQ6ICdBd3NTb2x1dGlvbnMtSUFNNCcsXG4gICAgICAgICAgICAgICAgcmVhc29uOiAnRGVtb25zdHJhdGUgYSBzdGFjayBsZXZlbCBzdXBwcmVzc2lvbi4nXG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgIGlkOiAnQXdzU29sdXRpb25zLUlBTTUnLFxuICAgICAgICAgICAgICAgIHJlYXNvbjogJ0RlbW9uc3RyYXRlIGEgc3RhY2sgbGV2ZWwgc3VwcHJlc3Npb24uJ1xuICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICBpZDogJ0F3c1NvbHV0aW9ucy1TUVMzJyxcbiAgICAgICAgICAgICAgICByZWFzb246ICdEZW1vbnN0cmF0ZSBhIHN0YWNrIGxldmVsIHN1cHByZXNzaW9uLidcbiAgICAgICAgICAgIH0sXG4gICAgICAgICAgICB7XG4gICAgICAgICAgICAgICAgaWQ6ICdBd3NTb2x1dGlvbnMtU1FTNCcsXG4gICAgICAgICAgICAgICAgcmVhc29uOiAnRGVtb25zdHJhdGUgYSBzdGFjayBsZXZlbCBzdXBwcmVzc2lvbi4nXG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgIGlkOiAnQXdzU29sdXRpb25zLUFUSDEnLFxuICAgICAgICAgICAgICAgIHJlYXNvbjogJ0RlbW9uc3RyYXRlIGEgc3RhY2sgbGV2ZWwgc3VwcHJlc3Npb24uJ1xuICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgICBpZDogJ0F3c1NvbHV0aW9ucy1LREYxJyxcbiAgICAgICAgICAgICAgICByZWFzb246ICdEZW1vbnN0cmF0ZSBhIHN0YWNrIGxldmVsIHN1cHByZXNzaW9uLidcbiAgICAgICAgICAgIH0sXG4gICAgICAgIF0pO1xuICAgIH1cbn1cbiJdfQ==