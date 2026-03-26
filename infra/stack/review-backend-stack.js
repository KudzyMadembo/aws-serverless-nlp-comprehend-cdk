"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReviewBackendStack = void 0;
const lambda = require("aws-cdk-lib/aws-lambda");
const ddb = require("aws-cdk-lib/aws-dynamodb");
const iam = require("aws-cdk-lib/aws-iam");
const aws_cdk_lib_1 = require("aws-cdk-lib");
const cdk_nag_1 = require("cdk-nag");
const aws_lambda_dynamodb_1 = require("@aws-solutions-constructs/aws-lambda-dynamodb");
const base = require("../../lib/template/stack/base/base-stack");
class ReviewBackendStack extends base.BaseStack {
    constructor(appContext, stackConfig) {
        var _a;
        super(appContext, stackConfig);
        const ddbConfig = stackConfig.DdbConfig;
        const lambdaConfig = stackConfig.LambdaConfig;
        // Step 1: Create the core write path for the application.
        // - API Lambda receives a review
        // - DynamoDB stores the review
        // - DynamoDB Streams is enabled so downstream analysis can react to inserts
        const ddbLambda = new aws_lambda_dynamodb_1.LambdaToDynamoDB(this, 'lambda-dynamodb', {
            dynamoTableProps: {
                tableName: this.withStackName(ddbConfig.DdbTableName),
                // Force AWS-managed key to avoid account default CMK issues.
                encryption: ddb.TableEncryption.AWS_MANAGED,
                partitionKey: {
                    name: ddbConfig.DdbTablePartitionKey,
                    type: ddb.AttributeType.STRING
                },
                sortKey: {
                    name: ddbConfig.DdbTableSortKey,
                    type: ddb.AttributeType.STRING
                },
                stream: ddb.StreamViewType.NEW_IMAGE
            },
            lambdaFunctionProps: {
                functionName: this.withStackName(lambdaConfig.LambdaFuncName),
                runtime: lambda.Runtime.PYTHON_3_9,
                code: lambda.Code.fromAsset(lambdaConfig.LambdaFuncCode),
                handler: lambdaConfig.LambdaFuncHandler,
                memorySize: lambdaConfig.LambdaFuncMemory,
                // Sentiment analysis calls can exceed default 3s timeout.
                timeout: aws_cdk_lib_1.Duration.seconds(15),
            }
        });
        // Step 2: Pass storage details into the Lambda at runtime.
        ddbLambda.lambdaFunction.addEnvironment('TABLE_NAME', ddbLambda.dynamoTable.tableName);
        ddbLambda.lambdaFunction.addEnvironment('TABLE_PARTITION', ddbConfig.DdbTablePartitionKey);
        ddbLambda.lambdaFunction.addEnvironment('TABLE_SORT', ddbConfig.DdbTableSortKey);
        // Step 3: Allow the write Lambda to run Comprehend sentiment detection.
        (_a = ddbLambda.lambdaFunction.role) === null || _a === void 0 ? void 0 : _a.addToPrincipalPolicy(new iam.PolicyStatement({
            resources: ['*'],
            actions: ['comprehend:DetectSentiment'],
        }));
        // Step 4: Store cross-stack references so later stacks can connect to this table/Lambda.
        this.putParameter(`${ddbConfig.DdbTableName}TableArn`, ddbLambda.dynamoTable.tableArn);
        this.putParameter(`${ddbConfig.DdbTableName}TableStreamArn`, ddbLambda.dynamoTable.tableStreamArn);
        this.putParameter(`${lambdaConfig.LambdaFuncName}FunctionArn`, ddbLambda.lambdaFunction.functionArn);
        this.putParameter(`${ddbConfig.DdbTableName}TableName`, ddbLambda.dynamoTable.tableName);
        this.nagSuppress(ddbLambda.lambdaFunction);
    }
    nagSuppress(func) {
        cdk_nag_1.NagSuppressions.addResourceSuppressions(func.role, [
            {
                id: 'AwsSolutions-IAM5',
                reason: `Suppress all AwsSolutions-IAM5 findings on LambdaFunc's role.`,
            },
        ], true);
    }
}
exports.ReviewBackendStack = ReviewBackendStack;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicmV2aWV3LWJhY2tlbmQtc3RhY2suanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyJyZXZpZXctYmFja2VuZC1zdGFjay50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOzs7QUFBQSxpREFBaUQ7QUFDakQsZ0RBQWdEO0FBQ2hELDJDQUEyQztBQUMzQyw2Q0FBdUM7QUFDdkMscUNBQXlDO0FBRXpDLHVGQUFpRjtBQUVqRixpRUFBaUU7QUF1QmpFLE1BQWEsa0JBQW1CLFNBQVEsSUFBSSxDQUFDLFNBQVM7SUFFbEQsWUFBWSxVQUFzQixFQUFFLFdBQXFDOztRQUNyRSxLQUFLLENBQUMsVUFBVSxFQUFFLFdBQVcsQ0FBQyxDQUFDO1FBRS9CLE1BQU0sU0FBUyxHQUFHLFdBQVcsQ0FBQyxTQUFTLENBQUM7UUFDeEMsTUFBTSxZQUFZLEdBQUcsV0FBVyxDQUFDLFlBQVksQ0FBQztRQUU5QywwREFBMEQ7UUFDMUQsaUNBQWlDO1FBQ2pDLCtCQUErQjtRQUMvQiw0RUFBNEU7UUFDNUUsTUFBTSxTQUFTLEdBQUcsSUFBSSxzQ0FBZ0IsQ0FBQyxJQUFJLEVBQUUsaUJBQWlCLEVBQUU7WUFDNUQsZ0JBQWdCLEVBQUU7Z0JBQ2QsU0FBUyxFQUFFLElBQUksQ0FBQyxhQUFhLENBQUMsU0FBUyxDQUFDLFlBQVksQ0FBQztnQkFDckQsNkRBQTZEO2dCQUM3RCxVQUFVLEVBQUUsR0FBRyxDQUFDLGVBQWUsQ0FBQyxXQUFXO2dCQUMzQyxZQUFZLEVBQUU7b0JBQ1YsSUFBSSxFQUFFLFNBQVMsQ0FBQyxvQkFBb0I7b0JBQ3BDLElBQUksRUFBRSxHQUFHLENBQUMsYUFBYSxDQUFDLE1BQU07aUJBQ2pDO2dCQUNELE9BQU8sRUFBRTtvQkFDTCxJQUFJLEVBQUUsU0FBUyxDQUFDLGVBQWU7b0JBQy9CLElBQUksRUFBRSxHQUFHLENBQUMsYUFBYSxDQUFDLE1BQU07aUJBQ2pDO2dCQUNELE1BQU0sRUFBRSxHQUFHLENBQUMsY0FBYyxDQUFDLFNBQVM7YUFDdkM7WUFDRCxtQkFBbUIsRUFBRTtnQkFDakIsWUFBWSxFQUFFLElBQUksQ0FBQyxhQUFhLENBQUMsWUFBWSxDQUFDLGNBQWMsQ0FBQztnQkFDN0QsT0FBTyxFQUFFLE1BQU0sQ0FBQyxPQUFPLENBQUMsVUFBVTtnQkFDbEMsSUFBSSxFQUFFLE1BQU0sQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLFlBQVksQ0FBQyxjQUFjLENBQUM7Z0JBQ3hELE9BQU8sRUFBRSxZQUFZLENBQUMsaUJBQWlCO2dCQUN2QyxVQUFVLEVBQUUsWUFBWSxDQUFDLGdCQUFnQjtnQkFDekMsMERBQTBEO2dCQUMxRCxPQUFPLEVBQUUsc0JBQVEsQ0FBQyxPQUFPLENBQUMsRUFBRSxDQUFDO2FBQ2hDO1NBQ0osQ0FBQyxDQUFDO1FBQ0gsMkRBQTJEO1FBQzNELFNBQVMsQ0FBQyxjQUFjLENBQUMsY0FBYyxDQUFDLFlBQVksRUFBRSxTQUFTLENBQUMsV0FBWSxDQUFDLFNBQVMsQ0FBQyxDQUFDO1FBQ3hGLFNBQVMsQ0FBQyxjQUFjLENBQUMsY0FBYyxDQUFDLGlCQUFpQixFQUFFLFNBQVMsQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDO1FBQzNGLFNBQVMsQ0FBQyxjQUFjLENBQUMsY0FBYyxDQUFDLFlBQVksRUFBRSxTQUFTLENBQUMsZUFBZSxDQUFDLENBQUM7UUFFakYsd0VBQXdFO1FBQ3hFLE1BQUEsU0FBUyxDQUFDLGNBQWMsQ0FBQyxJQUFJLDBDQUFFLG9CQUFvQixDQUFDLElBQUksR0FBRyxDQUFDLGVBQWUsQ0FBQztZQUN4RSxTQUFTLEVBQUUsQ0FBQyxHQUFHLENBQUM7WUFDaEIsT0FBTyxFQUFFLENBQUMsNEJBQTRCLENBQUM7U0FDMUMsQ0FBQyxFQUFFO1FBRUoseUZBQXlGO1FBQ3pGLElBQUksQ0FBQyxZQUFZLENBQUMsR0FBRyxTQUFTLENBQUMsWUFBWSxVQUFVLEVBQUUsU0FBUyxDQUFDLFdBQVcsQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUN2RixJQUFJLENBQUMsWUFBWSxDQUFDLEdBQUcsU0FBUyxDQUFDLFlBQVksZ0JBQWdCLEVBQUUsU0FBUyxDQUFDLFdBQVcsQ0FBQyxjQUFlLENBQUMsQ0FBQztRQUVwRyxJQUFJLENBQUMsWUFBWSxDQUFDLEdBQUcsWUFBWSxDQUFDLGNBQWMsYUFBYSxFQUFFLFNBQVMsQ0FBQyxjQUFjLENBQUMsV0FBVyxDQUFDLENBQUM7UUFDckcsSUFBSSxDQUFDLFlBQVksQ0FBQyxHQUFHLFNBQVMsQ0FBQyxZQUFZLFdBQVcsRUFBRSxTQUFTLENBQUMsV0FBVyxDQUFDLFNBQVMsQ0FBQyxDQUFDO1FBRXpGLElBQUksQ0FBQyxXQUFXLENBQUMsU0FBUyxDQUFDLGNBQWMsQ0FBQyxDQUFDO0lBQy9DLENBQUM7SUFFTyxXQUFXLENBQUMsSUFBcUI7UUFDckMseUJBQWUsQ0FBQyx1QkFBdUIsQ0FDbkMsSUFBSSxDQUFDLElBQUssRUFDVjtZQUNJO2dCQUNJLEVBQUUsRUFBRSxtQkFBbUI7Z0JBQ3ZCLE1BQU0sRUFBRSwrREFBK0Q7YUFDMUU7U0FDSixFQUNELElBQUksQ0FDUCxDQUFDO0lBQ04sQ0FBQztDQUNKO0FBdEVELGdEQXNFQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCAqIGFzIGxhbWJkYSBmcm9tICdhd3MtY2RrLWxpYi9hd3MtbGFtYmRhJztcbmltcG9ydCAqIGFzIGRkYiBmcm9tICdhd3MtY2RrLWxpYi9hd3MtZHluYW1vZGInO1xuaW1wb3J0ICogYXMgaWFtIGZyb20gJ2F3cy1jZGstbGliL2F3cy1pYW0nO1xuaW1wb3J0IHsgRHVyYXRpb24gfSBmcm9tICdhd3MtY2RrLWxpYic7XG5pbXBvcnQgeyBOYWdTdXBwcmVzc2lvbnMgfSBmcm9tICdjZGstbmFnJ1xuXG5pbXBvcnQgeyBMYW1iZGFUb0R5bmFtb0RCIH0gZnJvbSAnQGF3cy1zb2x1dGlvbnMtY29uc3RydWN0cy9hd3MtbGFtYmRhLWR5bmFtb2RiJztcblxuaW1wb3J0ICogYXMgYmFzZSBmcm9tICcuLi8uLi9saWIvdGVtcGxhdGUvc3RhY2svYmFzZS9iYXNlLXN0YWNrJztcbmltcG9ydCB7IEFwcENvbnRleHQgfSBmcm9tICcuLi8uLi9saWIvdGVtcGxhdGUvYXBwLWNvbnRleHQnO1xuaW1wb3J0IHsgU3RhY2tDb25maWcgfSBmcm9tICcuLi8uLi9saWIvdGVtcGxhdGUvYXBwLWNvbmZpZyc7XG5cblxuaW50ZXJmYWNlIExhbWJkYUNvbmZpZyB7XG4gICAgTGFtYmRhRnVuY05hbWU6IHN0cmluZztcbiAgICBMYW1iZGFGdW5jTWVtb3J5OiBudW1iZXI7XG4gICAgTGFtYmRhRnVuY0NvZGU6IHN0cmluZztcbiAgICBMYW1iZGFGdW5jSGFuZGxlcjogc3RyaW5nO1xufVxuXG5pbnRlcmZhY2UgRGRiQ29uZmlnIHtcbiAgICBEZGJUYWJsZU5hbWU6IHN0cmluZztcbiAgICBEZGJUYWJsZVBhcnRpdGlvbktleTogc3RyaW5nO1xuICAgIERkYlRhYmxlU29ydEtleTogc3RyaW5nO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIFJldmlld0JhY2tlbmRTdGFja0NvbmZpZyBleHRlbmRzIFN0YWNrQ29uZmlnIHtcbiAgICBMYW1iZGFDb25maWc6IExhbWJkYUNvbmZpZztcbiAgICBEZGJDb25maWc6IERkYkNvbmZpZztcbn1cblxuZXhwb3J0IGNsYXNzIFJldmlld0JhY2tlbmRTdGFjayBleHRlbmRzIGJhc2UuQmFzZVN0YWNrIHtcblxuICAgIGNvbnN0cnVjdG9yKGFwcENvbnRleHQ6IEFwcENvbnRleHQsIHN0YWNrQ29uZmlnOiBSZXZpZXdCYWNrZW5kU3RhY2tDb25maWcpIHtcbiAgICAgICAgc3VwZXIoYXBwQ29udGV4dCwgc3RhY2tDb25maWcpO1xuXG4gICAgICAgIGNvbnN0IGRkYkNvbmZpZyA9IHN0YWNrQ29uZmlnLkRkYkNvbmZpZztcbiAgICAgICAgY29uc3QgbGFtYmRhQ29uZmlnID0gc3RhY2tDb25maWcuTGFtYmRhQ29uZmlnO1xuXG4gICAgICAgIC8vIFN0ZXAgMTogQ3JlYXRlIHRoZSBjb3JlIHdyaXRlIHBhdGggZm9yIHRoZSBhcHBsaWNhdGlvbi5cbiAgICAgICAgLy8gLSBBUEkgTGFtYmRhIHJlY2VpdmVzIGEgcmV2aWV3XG4gICAgICAgIC8vIC0gRHluYW1vREIgc3RvcmVzIHRoZSByZXZpZXdcbiAgICAgICAgLy8gLSBEeW5hbW9EQiBTdHJlYW1zIGlzIGVuYWJsZWQgc28gZG93bnN0cmVhbSBhbmFseXNpcyBjYW4gcmVhY3QgdG8gaW5zZXJ0c1xuICAgICAgICBjb25zdCBkZGJMYW1iZGEgPSBuZXcgTGFtYmRhVG9EeW5hbW9EQih0aGlzLCAnbGFtYmRhLWR5bmFtb2RiJywge1xuICAgICAgICAgICAgZHluYW1vVGFibGVQcm9wczoge1xuICAgICAgICAgICAgICAgIHRhYmxlTmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKGRkYkNvbmZpZy5EZGJUYWJsZU5hbWUpLFxuICAgICAgICAgICAgICAgIC8vIEZvcmNlIEFXUy1tYW5hZ2VkIGtleSB0byBhdm9pZCBhY2NvdW50IGRlZmF1bHQgQ01LIGlzc3Vlcy5cbiAgICAgICAgICAgICAgICBlbmNyeXB0aW9uOiBkZGIuVGFibGVFbmNyeXB0aW9uLkFXU19NQU5BR0VELFxuICAgICAgICAgICAgICAgIHBhcnRpdGlvbktleToge1xuICAgICAgICAgICAgICAgICAgICBuYW1lOiBkZGJDb25maWcuRGRiVGFibGVQYXJ0aXRpb25LZXksXG4gICAgICAgICAgICAgICAgICAgIHR5cGU6IGRkYi5BdHRyaWJ1dGVUeXBlLlNUUklOR1xuICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgc29ydEtleToge1xuICAgICAgICAgICAgICAgICAgICBuYW1lOiBkZGJDb25maWcuRGRiVGFibGVTb3J0S2V5LFxuICAgICAgICAgICAgICAgICAgICB0eXBlOiBkZGIuQXR0cmlidXRlVHlwZS5TVFJJTkdcbiAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgIHN0cmVhbTogZGRiLlN0cmVhbVZpZXdUeXBlLk5FV19JTUFHRVxuICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIGxhbWJkYUZ1bmN0aW9uUHJvcHM6IHtcbiAgICAgICAgICAgICAgICBmdW5jdGlvbk5hbWU6IHRoaXMud2l0aFN0YWNrTmFtZShsYW1iZGFDb25maWcuTGFtYmRhRnVuY05hbWUpLFxuICAgICAgICAgICAgICAgIHJ1bnRpbWU6IGxhbWJkYS5SdW50aW1lLlBZVEhPTl8zXzksXG4gICAgICAgICAgICAgICAgY29kZTogbGFtYmRhLkNvZGUuZnJvbUFzc2V0KGxhbWJkYUNvbmZpZy5MYW1iZGFGdW5jQ29kZSksXG4gICAgICAgICAgICAgICAgaGFuZGxlcjogbGFtYmRhQ29uZmlnLkxhbWJkYUZ1bmNIYW5kbGVyLFxuICAgICAgICAgICAgICAgIG1lbW9yeVNpemU6IGxhbWJkYUNvbmZpZy5MYW1iZGFGdW5jTWVtb3J5LFxuICAgICAgICAgICAgICAgIC8vIFNlbnRpbWVudCBhbmFseXNpcyBjYWxscyBjYW4gZXhjZWVkIGRlZmF1bHQgM3MgdGltZW91dC5cbiAgICAgICAgICAgICAgICB0aW1lb3V0OiBEdXJhdGlvbi5zZWNvbmRzKDE1KSxcbiAgICAgICAgICAgIH1cbiAgICAgICAgfSk7XG4gICAgICAgIC8vIFN0ZXAgMjogUGFzcyBzdG9yYWdlIGRldGFpbHMgaW50byB0aGUgTGFtYmRhIGF0IHJ1bnRpbWUuXG4gICAgICAgIGRkYkxhbWJkYS5sYW1iZGFGdW5jdGlvbi5hZGRFbnZpcm9ubWVudCgnVEFCTEVfTkFNRScsIGRkYkxhbWJkYS5keW5hbW9UYWJsZSEudGFibGVOYW1lKTtcbiAgICAgICAgZGRiTGFtYmRhLmxhbWJkYUZ1bmN0aW9uLmFkZEVudmlyb25tZW50KCdUQUJMRV9QQVJUSVRJT04nLCBkZGJDb25maWcuRGRiVGFibGVQYXJ0aXRpb25LZXkpO1xuICAgICAgICBkZGJMYW1iZGEubGFtYmRhRnVuY3Rpb24uYWRkRW52aXJvbm1lbnQoJ1RBQkxFX1NPUlQnLCBkZGJDb25maWcuRGRiVGFibGVTb3J0S2V5KTtcblxuICAgICAgICAvLyBTdGVwIDM6IEFsbG93IHRoZSB3cml0ZSBMYW1iZGEgdG8gcnVuIENvbXByZWhlbmQgc2VudGltZW50IGRldGVjdGlvbi5cbiAgICAgICAgZGRiTGFtYmRhLmxhbWJkYUZ1bmN0aW9uLnJvbGU/LmFkZFRvUHJpbmNpcGFsUG9saWN5KG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgICAgIHJlc291cmNlczogWycqJ10sXG4gICAgICAgICAgICBhY3Rpb25zOiBbJ2NvbXByZWhlbmQ6RGV0ZWN0U2VudGltZW50J10sXG4gICAgICAgIH0pKTtcblxuICAgICAgICAvLyBTdGVwIDQ6IFN0b3JlIGNyb3NzLXN0YWNrIHJlZmVyZW5jZXMgc28gbGF0ZXIgc3RhY2tzIGNhbiBjb25uZWN0IHRvIHRoaXMgdGFibGUvTGFtYmRhLlxuICAgICAgICB0aGlzLnB1dFBhcmFtZXRlcihgJHtkZGJDb25maWcuRGRiVGFibGVOYW1lfVRhYmxlQXJuYCwgZGRiTGFtYmRhLmR5bmFtb1RhYmxlLnRhYmxlQXJuKTtcbiAgICAgICAgdGhpcy5wdXRQYXJhbWV0ZXIoYCR7ZGRiQ29uZmlnLkRkYlRhYmxlTmFtZX1UYWJsZVN0cmVhbUFybmAsIGRkYkxhbWJkYS5keW5hbW9UYWJsZS50YWJsZVN0cmVhbUFybiEpO1xuXG4gICAgICAgIHRoaXMucHV0UGFyYW1ldGVyKGAke2xhbWJkYUNvbmZpZy5MYW1iZGFGdW5jTmFtZX1GdW5jdGlvbkFybmAsIGRkYkxhbWJkYS5sYW1iZGFGdW5jdGlvbi5mdW5jdGlvbkFybik7XG4gICAgICAgIHRoaXMucHV0UGFyYW1ldGVyKGAke2RkYkNvbmZpZy5EZGJUYWJsZU5hbWV9VGFibGVOYW1lYCwgZGRiTGFtYmRhLmR5bmFtb1RhYmxlLnRhYmxlTmFtZSk7XG5cbiAgICAgICAgdGhpcy5uYWdTdXBwcmVzcyhkZGJMYW1iZGEubGFtYmRhRnVuY3Rpb24pO1xuICAgIH1cblxuICAgIHByaXZhdGUgbmFnU3VwcHJlc3MoZnVuYzogbGFtYmRhLkZ1bmN0aW9uKSB7XG4gICAgICAgIE5hZ1N1cHByZXNzaW9ucy5hZGRSZXNvdXJjZVN1cHByZXNzaW9ucyhcbiAgICAgICAgICAgIGZ1bmMucm9sZSEsXG4gICAgICAgICAgICBbXG4gICAgICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgICAgICBpZDogJ0F3c1NvbHV0aW9ucy1JQU01JyxcbiAgICAgICAgICAgICAgICAgICAgcmVhc29uOiBgU3VwcHJlc3MgYWxsIEF3c1NvbHV0aW9ucy1JQU01IGZpbmRpbmdzIG9uIExhbWJkYUZ1bmMncyByb2xlLmAsXG4gICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIF0sXG4gICAgICAgICAgICB0cnVlXG4gICAgICAgICk7XG4gICAgfVxufVxuIl19