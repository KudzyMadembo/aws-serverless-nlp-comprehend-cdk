"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApiGatewayStack = void 0;
const apigateway = require("aws-cdk-lib/aws-apigateway");
const lambda = require("aws-cdk-lib/aws-lambda");
const iam = require("aws-cdk-lib/aws-iam");
const cdk_nag_1 = require("cdk-nag");
const core_1 = require("@aws-solutions-constructs/core");
const aws_wafwebacl_apigateway_1 = require("@aws-solutions-constructs/aws-wafwebacl-apigateway");
const aws_cognito_apigateway_lambda_1 = require("@aws-solutions-constructs/aws-cognito-apigateway-lambda");
const base = require("../../lib/template/stack/base/base-stack");
class ApiGatewayStack extends base.BaseStack {
    constructor(appContext, stackConfig) {
        super(appContext, stackConfig);
        const apiConfig = stackConfig.ApiConfig;
        const cognitoConfig = stackConfig.CognitoConfig;
        const wafConfig = stackConfig.WafConfig;
        // Step 1: Build the API entrypoint and authentication boundary.
        // This construct creates:
        // - API Gateway (public HTTP interface)
        // - Cognito User Pool + App Client (auth)
        // - a default Lambda for undefined routes
        const apiLambda = new aws_cognito_apigateway_lambda_1.CognitoToApiGatewayToLambda(this, 'apigateway-cognito-lambda', {
            apiGatewayProps: {
                restApiName: this.withStackName(apiConfig.ApiGatewayName),
                endpointConfiguration: {
                    types: [apigateway.EndpointType.REGIONAL]
                },
                proxy: false,
                deployOptions: {
                    loggingLevel: apigateway.MethodLoggingLevel.ERROR,
                },
            },
            cognitoUserPoolProps: {
                userPoolName: this.withStackName(cognitoConfig.CognitoUserPoolName),
                passwordPolicy: {
                    requireSymbols: true,
                    minLength: 8,
                    requireUppercase: true,
                    requireDigits: true
                }
            },
            cognitoUserPoolClientProps: {
                authFlows: {
                    userPassword: true,
                    userSrp: true,
                    custom: true,
                }
            },
            existingLambdaObj: this.createDefaultHandler()
        });
        // Step 2: Attach WAF managed rules to protect API Gateway.
        new aws_wafwebacl_apigateway_1.WafwebaclToApiGateway(this, 'wafwebacl-apigateway', {
            existingApiGatewayInterface: apiLambda.apiGateway,
            webaclProps: this.createWafwebaclProps('REGIONAL', wafConfig.WafAwsManagedRules)
        });
        // Step 3: Connect each configured REST resource to the target backend Lambda.
        apiConfig.ResourceMapping.forEach(item => {
            const resource = apiLambda.apiGateway.root.addResource(item.ResourceName);
            this.addCorsOptions(resource);
            const lambdaFuncArn = this.getParameter(`${item.LambdaFuncName}FunctionArn`);
            const lambdaFunc = lambda.Function.fromFunctionArn(this, item.LambdaFuncName, lambdaFuncArn);
            const lambdaFuncIntegration = new apigateway.LambdaIntegration(lambdaFunc, {
                credentialsRole: this.getCredentialRole(item.LambdaFuncName, lambdaFuncArn)
            });
            for (let method of item.Methods) {
                resource.addMethod(method, lambdaFuncIntegration, {
                    requestValidatorOptions: { validateRequestParameters: true }
                });
            }
        });
        apiLambda.addAuthorizers();
        // Step 4: Export API/Cognito identifiers for scripts, dashboard stack, and simulation.
        this.putParameter('RestApiName', apiLambda.apiGateway.restApiName);
        this.putParameter('UserPoolId', apiLambda.userPool.userPoolId);
        this.putParameter('UserPoolClientId', apiLambda.userPoolClient.userPoolClientId);
        this.exportOutput('RestApiUrl', apiLambda.apiGateway.url);
        this.exportOutput('UserPoolId', apiLambda.userPool.userPoolId);
        this.exportOutput('UserPoolClientId', apiLambda.userPoolClient.userPoolClientId);
        this.nagSuppressCOG2(apiLambda.userPool);
        this.nagSuppressIAM5(apiLambda.apiGatewayCloudWatchRole);
    }
    getCredentialRole(funcName, funcArn) {
        if (this.credentialRole == undefined) {
            this.credentialRole = new iam.Role(this, `integration-role`, {
                roleName: this.withStackName('GatewayIntegrationRole'),
                assumedBy: new iam.ServicePrincipal('apigateway.amazonaws.com'),
            });
        }
        this.credentialRole.attachInlinePolicy(new iam.Policy(this, `${funcName}-integration-role-policy`, {
            statements: [
                new iam.PolicyStatement({
                    effect: iam.Effect.ALLOW,
                    actions: ['lambda:InvokeFunction'],
                    resources: [funcArn],
                })
            ]
        }));
        return this.credentialRole;
    }
    createDefaultHandler() {
        const role = new iam.Role(this, 'default-func-role', {
            assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
        });
        const lambdaFunc = new lambda.Function(this, 'default-func', {
            functionName: this.withStackName('DefaultFunc'),
            runtime: lambda.Runtime.PYTHON_3_9,
            handler: 'index.handle',
            code: lambda.Code.fromInline(`
import json
def handle(event, context):
    body_dict = {
        'Status': 'fail',
        'Message': 'not-defined resource'
    }

    return {
        'statusCode': 200,
        'headers': {'Content-Type': 'application/json'},
        'body': json.dumps(body_dict)
    }
            `),
            role
        });
        return lambdaFunc;
    }
    createWafwebaclProps(webaclScope, awsManagedGroupNames) {
        // https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-list.html
        // aws wafv2 list-available-managed-rule-groups --scope=REGIONAL
        // https://github.com/awslabs/aws-solutions-constructs/blob/main/source/patterns/%40aws-solutions-constructs/core/lib/waf-defaults.ts
        return {
            defaultAction: {
                allow: {}
            },
            scope: webaclScope,
            visibilityConfig: {
                cloudWatchMetricsEnabled: true,
                metricName: 'webACL',
                sampledRequestsEnabled: true
            },
            rules: awsManagedGroupNames.map((item, index) => {
                return core_1.wrapManagedRuleSet(item, 'AWS', index);
            })
        };
    }
    addCorsOptions(apiResource) {
        apiResource.addMethod('OPTIONS', new apigateway.MockIntegration({
            integrationResponses: [{
                    statusCode: '200',
                    responseParameters: {
                        'method.response.header.Access-Control-Allow-Headers': "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'",
                        'method.response.header.Access-Control-Allow-Origin': "'*'",
                        'method.response.header.Access-Control-Allow-Methods': "'OPTIONS,POST'",
                    },
                }],
            passthroughBehavior: apigateway.PassthroughBehavior.NEVER,
            requestTemplates: {
                "application/json": "{\"statusCode\": 200}"
            },
        }), {
            methodResponses: [{
                    statusCode: '200',
                    responseParameters: {
                        'method.response.header.Access-Control-Allow-Headers': true,
                        'method.response.header.Access-Control-Allow-Methods': true,
                        'method.response.header.Access-Control-Allow-Origin': true,
                    },
                }]
        });
    }
    nagSuppressIAM5(role) {
        cdk_nag_1.NagSuppressions.addResourceSuppressions(role, [
            {
                id: 'AwsSolutions-IAM5',
                reason: `Suppress all AwsSolutions-IAM5 findings.`,
            },
        ], true);
    }
    nagSuppressCOG2(resource) {
        cdk_nag_1.NagSuppressions.addResourceSuppressions(resource, [
            {
                id: 'AwsSolutions-COG2',
                reason: `Suppress all AwsSolutions-COG2 findings.`,
            },
        ], true);
    }
}
exports.ApiGatewayStack = ApiGatewayStack;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYXBpLWdhdGV3YXktc3RhY2suanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyJhcGktZ2F0ZXdheS1zdGFjay50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOzs7QUFDQSx5REFBeUQ7QUFDekQsaURBQWlEO0FBQ2pELDJDQUEyQztBQUMzQyxxQ0FBeUM7QUFFekMseURBQW9FO0FBQ3BFLGlHQUEyRjtBQUMzRiwyR0FBc0c7QUFFdEcsaUVBQWlFO0FBK0JqRSxNQUFhLGVBQWdCLFNBQVEsSUFBSSxDQUFDLFNBQVM7SUFHL0MsWUFBWSxVQUFzQixFQUFFLFdBQWtDO1FBQ2xFLEtBQUssQ0FBQyxVQUFVLEVBQUUsV0FBVyxDQUFDLENBQUM7UUFFL0IsTUFBTSxTQUFTLEdBQUcsV0FBVyxDQUFDLFNBQVMsQ0FBQztRQUN4QyxNQUFNLGFBQWEsR0FBRyxXQUFXLENBQUMsYUFBYSxDQUFDO1FBQ2hELE1BQU0sU0FBUyxHQUFHLFdBQVcsQ0FBQyxTQUFTLENBQUM7UUFFeEMsZ0VBQWdFO1FBQ2hFLDBCQUEwQjtRQUMxQix3Q0FBd0M7UUFDeEMsMENBQTBDO1FBQzFDLDBDQUEwQztRQUMxQyxNQUFNLFNBQVMsR0FBRyxJQUFJLDJEQUEyQixDQUFDLElBQUksRUFBRSwyQkFBMkIsRUFBRTtZQUNqRixlQUFlLEVBQUU7Z0JBQ2IsV0FBVyxFQUFFLElBQUksQ0FBQyxhQUFhLENBQUMsU0FBUyxDQUFDLGNBQWMsQ0FBQztnQkFDekQscUJBQXFCLEVBQUU7b0JBQ25CLEtBQUssRUFBRSxDQUFDLFVBQVUsQ0FBQyxZQUFZLENBQUMsUUFBUSxDQUFDO2lCQUM1QztnQkFDRCxLQUFLLEVBQUUsS0FBSztnQkFDWixhQUFhLEVBQUU7b0JBQ1gsWUFBWSxFQUFFLFVBQVUsQ0FBQyxrQkFBa0IsQ0FBQyxLQUFLO2lCQUNwRDthQUNKO1lBQ0Qsb0JBQW9CLEVBQUU7Z0JBQ2xCLFlBQVksRUFBRSxJQUFJLENBQUMsYUFBYSxDQUFDLGFBQWEsQ0FBQyxtQkFBbUIsQ0FBQztnQkFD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REFBcUQsRUFBRSxJQUFJO3dCQUMzRCxxREFBcUQsRUFBRSxJQUFJO3dCQUMzRCxvREFBb0QsRUFBRSxJQUFJO3FCQUM3RDtpQkFDSixDQUFDO1NBQ0wsQ0FBQyxDQUFBO0lBQ04sQ0FBQztJQUVPLGVBQWUsQ0FBQyxJQUFlO1FBQ25DLHlCQUFlLENBQUMsdUJBQXVCLENBQ25DLElBQUksRUFDSjtZQUNJO2dCQUNJLEVBQUUsRUFBRSxtQkFBbUI7Z0JBQ3ZCLE1BQU0sRUFBRSwwQ0FBMEM7YUFDckQ7U0FDSixFQUNELElBQUksQ0FDUCxDQUFDO0lBQ04sQ0FBQztJQUVPLGVBQWUsQ0FBQyxRQUFtQjtRQUN2Qyx5QkFBZSxDQUFDLHVCQUF1QixDQUNuQyxRQUFRLEVBQ1I7WUFDSTtnQkFDSSxFQUFFLEVBQUUsbUJBQW1CO2dCQUN2QixNQUFNLEVBQUUsMENBQTBDO2FBQ3JEO1NBQ0osRUFDRCxJQUFJLENBQ1AsQ0FBQztJQUNOLENBQUM7Q0FDSjtBQXhNRCwwQ0F3TUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBDb25zdHJ1Y3QgfSBmcm9tICdjb25zdHJ1Y3RzJztcbmltcG9ydCAqIGFzIGFwaWdhdGV3YXkgZnJvbSAnYXdzLWNkay1saWIvYXdzLWFwaWdhdGV3YXknO1xuaW1wb3J0ICogYXMgbGFtYmRhIGZyb20gJ2F3cy1jZGstbGliL2F3cy1sYW1iZGEnO1xuaW1wb3J0ICogYXMgaWFtIGZyb20gJ2F3cy1jZGstbGliL2F3cy1pYW0nO1xuaW1wb3J0IHsgTmFnU3VwcHJlc3Npb25zIH0gZnJvbSAnY2RrLW5hZydcblxuaW1wb3J0IHsgd3JhcE1hbmFnZWRSdWxlU2V0IH0gZnJvbSBcIkBhd3Mtc29sdXRpb25zLWNvbnN0cnVjdHMvY29yZVwiO1xuaW1wb3J0IHsgV2Fmd2ViYWNsVG9BcGlHYXRld2F5IH0gZnJvbSBcIkBhd3Mtc29sdXRpb25zLWNvbnN0cnVjdHMvYXdzLXdhZndlYmFjbC1hcGlnYXRld2F5XCI7XG5pbXBvcnQgeyBDb2duaXRvVG9BcGlHYXRld2F5VG9MYW1iZGEgfSBmcm9tIFwiQGF3cy1zb2x1dGlvbnMtY29uc3RydWN0cy9hd3MtY29nbml0by1hcGlnYXRld2F5LWxhbWJkYVwiO1xuXG5pbXBvcnQgKiBhcyBiYXNlIGZyb20gJy4uLy4uL2xpYi90ZW1wbGF0ZS9zdGFjay9iYXNlL2Jhc2Utc3RhY2snO1xuaW1wb3J0IHsgQXBwQ29udGV4dCB9IGZyb20gJy4uLy4uL2xpYi90ZW1wbGF0ZS9hcHAtY29udGV4dCc7XG5pbXBvcnQgeyBTdGFja0NvbmZpZyB9IGZyb20gJy4uLy4uL2xpYi90ZW1wbGF0ZS9hcHAtY29uZmlnJztcblxuXG5pbnRlcmZhY2UgUmVzb3VyY2VNYXBwaW5nIHtcbiAgICBSZXNvdXJjZU5hbWU6IHN0cmluZztcbiAgICBMYW1iZGFGdW5jTmFtZTogc3RyaW5nO1xuICAgIE1ldGhvZHM6IHN0cmluZ1tdO1xufVxuXG5pbnRlcmZhY2UgQXBpQ29uZmlnIHtcbiAgICBBcGlHYXRld2F5TmFtZTogc3RyaW5nO1xuICAgIFJlc291cmNlTWFwcGluZzogUmVzb3VyY2VNYXBwaW5nW107XG59XG5cbmludGVyZmFjZSBDb2duaXRvQ29uZmlnIHtcbiAgICBDb2duaXRvVXNlclBvb2xOYW1lOiBzdHJpbmc7XG59XG5cbmludGVyZmFjZSBXYWZDb25maWcge1xuICAgIFdlYkFjbE5hbWU6IHN0cmluZztcbiAgICBXYWZBd3NNYW5hZ2VkUnVsZXM6IHN0cmluZ1tdO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIEFwaUdhdGV3YXlTdGFja0NvbmZpZyBleHRlbmRzIFN0YWNrQ29uZmlnIHtcbiAgICBBcGlDb25maWc6IEFwaUNvbmZpZztcbiAgICBDb2duaXRvQ29uZmlnOiBDb2duaXRvQ29uZmlnO1xuICAgIFdhZkNvbmZpZzogV2FmQ29uZmlnO1xufVxuXG5leHBvcnQgY2xhc3MgQXBpR2F0ZXdheVN0YWNrIGV4dGVuZHMgYmFzZS5CYXNlU3RhY2sge1xuICAgIHByaXZhdGUgY3JlZGVudGlhbFJvbGU6IGlhbS5Sb2xlO1xuXG4gICAgY29uc3RydWN0b3IoYXBwQ29udGV4dDogQXBwQ29udGV4dCwgc3RhY2tDb25maWc6IEFwaUdhdGV3YXlTdGFja0NvbmZpZykge1xuICAgICAgICBzdXBlcihhcHBDb250ZXh0LCBzdGFja0NvbmZpZyk7XG5cbiAgICAgICAgY29uc3QgYXBpQ29uZmlnID0gc3RhY2tDb25maWcuQXBpQ29uZmlnO1xuICAgICAgICBjb25zdCBjb2duaXRvQ29uZmlnID0gc3RhY2tDb25maWcuQ29nbml0b0NvbmZpZztcbiAgICAgICAgY29uc3Qgd2FmQ29uZmlnID0gc3RhY2tDb25maWcuV2FmQ29uZmlnO1xuXG4gICAgICAgIC8vIFN0ZXAgMTogQnVpbGQgdGhlIEFQSSBlbnRyeXBvaW50IGFuZCBhdXRoZW50aWNhdGlvbiBib3VuZGFyeS5cbiAgICAgICAgLy8gVGhpcyBjb25zdHJ1Y3QgY3JlYXRlczpcbiAgICAgICAgLy8gLSBBUEkgR2F0ZXdheSAocHVibGljIEhUVFAgaW50ZXJmYWNlKVxuICAgICAgICAvLyAtIENvZ25pdG8gVXNlciBQb29sICsgQXBwIENsaWVudCAoYXV0aClcbiAgICAgICAgLy8gLSBhIGRlZmF1bHQgTGFtYmRhIGZvciB1bmRlZmluZWQgcm91dGVzXG4gICAgICAgIGNvbnN0IGFwaUxhbWJkYSA9IG5ldyBDb2duaXRvVG9BcGlHYXRld2F5VG9MYW1iZGEodGhpcywgJ2FwaWdhdGV3YXktY29nbml0by1sYW1iZGEnLCB7XG4gICAgICAgICAgICBhcGlHYXRld2F5UHJvcHM6IHtcbiAgICAgICAgICAgICAgICByZXN0QXBpTmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKGFwaUNvbmZpZy5BcGlHYXRld2F5TmFtZSksXG4gICAgICAgICAgICAgICAgZW5kcG9pbnRDb25maWd1cmF0aW9uOiB7XG4gICAgICAgICAgICAgICAgICAgIHR5cGVzOiBbYXBpZ2F0ZXdheS5FbmRwb2ludFR5cGUuUkVHSU9OQUxdXG4gICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgICAgICBwcm94eTogZmFsc2UsXG4gICAgICAgICAgICAgICAgZGVwbG95T3B0aW9uczoge1xuICAgICAgICAgICAgICAgICAgICBsb2dnaW5nTGV2ZWw6IGFwaWdhdGV3YXkuTWV0aG9kTG9nZ2luZ0xldmVsLkVSUk9SLFxuICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAgY29nbml0b1VzZXJQb29sUHJvcHM6IHtcbiAgICAgICAgICAgICAgICB1c2VyUG9vbE5hbWU6IHRoaXMud2l0aFN0YWNrTmFtZShjb2duaXRvQ29uZmlnLkNvZ25pdG9Vc2VyUG9vbE5hbWUpLFxuICAgICAgICAgICAgICAgIHBhc3N3b3JkUG9saWN5OiB7XG4gICAgICAgICAgICAgICAgICAgIHJlcXVpcmVTeW1ib2xzOiB0cnVlLFxuICAgICAgICAgICAgICAgICAgICBtaW5MZW5ndGg6IDgsXG4gICAgICAgICAgICAgICAgICAgIHJlcXVpcmVVcHBlcmNhc2U6IHRydWUsXG4gICAgICAgICAgICAgICAgICAgIHJlcXVpcmVEaWdpdHM6IHRydWVcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAgY29nbml0b1VzZXJQb29sQ2xpZW50UHJvcHM6IHtcbiAgICAgICAgICAgICAgICBhdXRoRmxvd3M6IHtcbiAgICAgICAgICAgICAgICAgICAgdXNlclBhc3N3b3JkOiB0cnVlLFxuICAgICAgICAgICAgICAgICAgICB1c2VyU3JwOiB0cnVlLFxuICAgICAgICAgICAgICAgICAgICBjdXN0b206IHRydWUsXG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIGV4aXN0aW5nTGFtYmRhT2JqOiB0aGlzLmNyZWF0ZURlZmF1bHRIYW5kbGVyKClcbiAgICAgICAgfSk7XG5cbiAgICAgICAgLy8gU3RlcCAyOiBBdHRhY2ggV0FGIG1hbmFnZWQgcnVsZXMgdG8gcHJvdGVjdCBBUEkgR2F0ZXdheS5cbiAgICAgICAgbmV3IFdhZndlYmFjbFRvQXBpR2F0ZXdheSh0aGlzLCAnd2Fmd2ViYWNsLWFwaWdhdGV3YXknLCB7XG4gICAgICAgICAgICBleGlzdGluZ0FwaUdhdGV3YXlJbnRlcmZhY2U6IGFwaUxhbWJkYS5hcGlHYXRld2F5LFxuICAgICAgICAgICAgd2ViYWNsUHJvcHM6IHRoaXMuY3JlYXRlV2Fmd2ViYWNsUHJvcHMoJ1JFR0lPTkFMJywgd2FmQ29uZmlnLldhZkF3c01hbmFnZWRSdWxlcylcbiAgICAgICAgfSk7XG5cbiAgICAgICAgLy8gU3RlcCAzOiBDb25uZWN0IGVhY2ggY29uZmlndXJlZCBSRVNUIHJlc291cmNlIHRvIHRoZSB0YXJnZXQgYmFja2VuZCBMYW1iZGEuXG4gICAgICAgIGFwaUNvbmZpZy5SZXNvdXJjZU1hcHBpbmcuZm9yRWFjaChpdGVtID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHJlc291cmNlID0gYXBpTGFtYmRhLmFwaUdhdGV3YXkucm9vdC5hZGRSZXNvdXJjZShpdGVtLlJlc291cmNlTmFtZSk7XG4gICAgICAgICAgICB0aGlzLmFkZENvcnNPcHRpb25zKHJlc291cmNlKTtcblxuICAgICAgICAgICAgY29uc3QgbGFtYmRhRnVuY0FybiA9IHRoaXMuZ2V0UGFyYW1ldGVyKGAke2l0ZW0uTGFtYmRhRnVuY05hbWV9RnVuY3Rpb25Bcm5gKTtcbiAgICAgICAgICAgIGNvbnN0IGxhbWJkYUZ1bmMgPSBsYW1iZGEuRnVuY3Rpb24uZnJvbUZ1bmN0aW9uQXJuKHRoaXMsIGl0ZW0uTGFtYmRhRnVuY05hbWUsIGxhbWJkYUZ1bmNBcm4pO1xuICAgICAgICAgICAgY29uc3QgbGFtYmRhRnVuY0ludGVncmF0aW9uID0gbmV3IGFwaWdhdGV3YXkuTGFtYmRhSW50ZWdyYXRpb24obGFtYmRhRnVuYywge1xuICAgICAgICAgICAgICAgIGNyZWRlbnRpYWxzUm9sZTogdGhpcy5nZXRDcmVkZW50aWFsUm9sZShpdGVtLkxhbWJkYUZ1bmNOYW1lLCBsYW1iZGFGdW5jQXJuKVxuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgICBmb3IgKGxldCBtZXRob2Qgb2YgaXRlbS5NZXRob2RzKSB7XG4gICAgICAgICAgICAgICAgcmVzb3VyY2UuYWRkTWV0aG9kKG1ldGhvZCwgbGFtYmRhRnVuY0ludGVncmF0aW9uLCB7XG4gICAgICAgICAgICAgICAgICAgIHJlcXVlc3RWYWxpZGF0b3JPcHRpb25zOiB7dmFsaWRhdGVSZXF1ZXN0UGFyYW1ldGVyczogdHJ1ZX0gfSk7XG4gICAgICAgICAgICB9XG4gICAgICAgIH0pO1xuICAgICAgICBhcGlMYW1iZGEuYWRkQXV0aG9yaXplcnMoKTtcblxuICAgICAgICAvLyBTdGVwIDQ6IEV4cG9ydCBBUEkvQ29nbml0byBpZGVudGlmaWVycyBmb3Igc2NyaXB0cywgZGFzaGJvYXJkIHN0YWNrLCBhbmQgc2ltdWxhdGlvbi5cbiAgICAgICAgdGhpcy5wdXRQYXJhbWV0ZXIoJ1Jlc3RBcGlOYW1lJywgYXBpTGFtYmRhLmFwaUdhdGV3YXkucmVzdEFwaU5hbWUpO1xuICAgICAgICB0aGlzLnB1dFBhcmFtZXRlcignVXNlclBvb2xJZCcsIGFwaUxhbWJkYS51c2VyUG9vbC51c2VyUG9vbElkKTtcbiAgICAgICAgdGhpcy5wdXRQYXJhbWV0ZXIoJ1VzZXJQb29sQ2xpZW50SWQnLCBhcGlMYW1iZGEudXNlclBvb2xDbGllbnQudXNlclBvb2xDbGllbnRJZCk7XG5cbiAgICAgICAgdGhpcy5leHBvcnRPdXRwdXQoJ1Jlc3RBcGlVcmwnLCBhcGlMYW1iZGEuYXBpR2F0ZXdheS51cmwpO1xuICAgICAgICB0aGlzLmV4cG9ydE91dHB1dCgnVXNlclBvb2xJZCcsIGFwaUxhbWJkYS51c2VyUG9vbC51c2VyUG9vbElkKTtcbiAgICAgICAgdGhpcy5leHBvcnRPdXRwdXQoJ1VzZXJQb29sQ2xpZW50SWQnLCBhcGlMYW1iZGEudXNlclBvb2xDbGllbnQudXNlclBvb2xDbGllbnRJZCk7XG5cbiAgICAgICAgdGhpcy5uYWdTdXBwcmVzc0NPRzIoYXBpTGFtYmRhLnVzZXJQb29sKTtcbiAgICAgICAgdGhpcy5uYWdTdXBwcmVzc0lBTTUoYXBpTGFtYmRhLmFwaUdhdGV3YXlDbG91ZFdhdGNoUm9sZSEpO1xuICAgIH1cblxuICAgIHByaXZhdGUgZ2V0Q3JlZGVudGlhbFJvbGUoZnVuY05hbWU6IHN0cmluZywgZnVuY0Fybjogc3RyaW5nKSB7XG4gICAgICAgIGlmICh0aGlzLmNyZWRlbnRpYWxSb2xlID09IHVuZGVmaW5lZCkge1xuICAgICAgICAgICAgdGhpcy5jcmVkZW50aWFsUm9sZSA9IG5ldyBpYW0uUm9sZSh0aGlzLCBgaW50ZWdyYXRpb24tcm9sZWAsIHtcbiAgICAgICAgICAgICAgICByb2xlTmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKCdHYXRld2F5SW50ZWdyYXRpb25Sb2xlJyksXG4gICAgICAgICAgICAgICAgYXNzdW1lZEJ5OiBuZXcgaWFtLlNlcnZpY2VQcmluY2lwYWwoJ2FwaWdhdGV3YXkuYW1hem9uYXdzLmNvbScpLFxuICAgICAgICAgICAgfSk7XG4gICAgICAgIH1cbiAgICAgICAgdGhpcy5jcmVkZW50aWFsUm9sZS5hdHRhY2hJbmxpbmVQb2xpY3kobmV3IGlhbS5Qb2xpY3kodGhpcywgYCR7ZnVuY05hbWV9LWludGVncmF0aW9uLXJvbGUtcG9saWN5YCwge1xuICAgICAgICAgICAgc3RhdGVtZW50czogW1xuICAgICAgICAgICAgICAgIG5ldyBpYW0uUG9saWN5U3RhdGVtZW50KHtcbiAgICAgICAgICAgICAgICAgICAgZWZmZWN0OiBpYW0uRWZmZWN0LkFMTE9XLFxuICAgICAgICAgICAgICAgICAgICBhY3Rpb25zOiBbJ2xhbWJkYTpJbnZva2VGdW5jdGlvbiddLFxuICAgICAgICAgICAgICAgICAgICByZXNvdXJjZXM6IFtmdW5jQXJuXSxcbiAgICAgICAgICAgICAgICB9KVxuICAgICAgICAgICAgXVxuICAgICAgICB9KSk7XG4gICAgICAgIHJldHVybiB0aGlzLmNyZWRlbnRpYWxSb2xlO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlRGVmYXVsdEhhbmRsZXIoKTogbGFtYmRhLkZ1bmN0aW9uIHtcbiAgICAgICAgY29uc3Qgcm9sZSA9IG5ldyBpYW0uUm9sZSh0aGlzLCAnZGVmYXVsdC1mdW5jLXJvbGUnLCB7XG4gICAgICAgICAgICBhc3N1bWVkQnk6IG5ldyBpYW0uU2VydmljZVByaW5jaXBhbCgnbGFtYmRhLmFtYXpvbmF3cy5jb20nKSxcbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgbGFtYmRhRnVuYyA9IG5ldyBsYW1iZGEuRnVuY3Rpb24odGhpcywgJ2RlZmF1bHQtZnVuYycsIHtcbiAgICAgICAgICAgIGZ1bmN0aW9uTmFtZTogdGhpcy53aXRoU3RhY2tOYW1lKCdEZWZhdWx0RnVuYycpLFxuICAgICAgICAgICAgcnVudGltZTogbGFtYmRhLlJ1bnRpbWUuUFlUSE9OXzNfOSxcbiAgICAgICAgICAgIGhhbmRsZXI6ICdpbmRleC5oYW5kbGUnLFxuICAgICAgICAgICAgY29kZTogbGFtYmRhLkNvZGUuZnJvbUlubGluZShgXG5pbXBvcnQganNvblxuZGVmIGhhbmRsZShldmVudCwgY29udGV4dCk6XG4gICAgYm9keV9kaWN0ID0ge1xuICAgICAgICAnU3RhdHVzJzogJ2ZhaWwnLFxuICAgICAgICAnTWVzc2FnZSc6ICdub3QtZGVmaW5lZCByZXNvdXJjZSdcbiAgICB9XG5cbiAgICByZXR1cm4ge1xuICAgICAgICAnc3RhdHVzQ29kZSc6IDIwMCxcbiAgICAgICAgJ2hlYWRlcnMnOiB7J0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJ30sXG4gICAgICAgICdib2R5JzoganNvbi5kdW1wcyhib2R5X2RpY3QpXG4gICAgfVxuICAgICAgICAgICAgYCksXG4gICAgICAgICAgICByb2xlXG4gICAgICAgIH0pO1xuXG4gICAgICAgIHJldHVybiBsYW1iZGFGdW5jO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlV2Fmd2ViYWNsUHJvcHMod2ViYWNsU2NvcGU6IHN0cmluZywgYXdzTWFuYWdlZEdyb3VwTmFtZXM6IHN0cmluZ1tdKSB7XG4gICAgICAgIC8vIGh0dHBzOi8vZG9jcy5hd3MuYW1hem9uLmNvbS93YWYvbGF0ZXN0L2RldmVsb3Blcmd1aWRlL2F3cy1tYW5hZ2VkLXJ1bGUtZ3JvdXBzLWxpc3QuaHRtbFxuICAgICAgICAvLyBhd3Mgd2FmdjIgbGlzdC1hdmFpbGFibGUtbWFuYWdlZC1ydWxlLWdyb3VwcyAtLXNjb3BlPVJFR0lPTkFMXG4gICAgICAgIC8vIGh0dHBzOi8vZ2l0aHViLmNvbS9hd3NsYWJzL2F3cy1zb2x1dGlvbnMtY29uc3RydWN0cy9ibG9iL21haW4vc291cmNlL3BhdHRlcm5zLyU0MGF3cy1zb2x1dGlvbnMtY29uc3RydWN0cy9jb3JlL2xpYi93YWYtZGVmYXVsdHMudHNcbiAgICAgICAgcmV0dXJuIHtcbiAgICAgICAgICAgIGRlZmF1bHRBY3Rpb246IHtcbiAgICAgICAgICAgICAgICBhbGxvdzoge31cbiAgICAgICAgICAgIH0sXG4gICAgICAgICAgICBzY29wZTogd2ViYWNsU2NvcGUsXG4gICAgICAgICAgICB2aXNpYmlsaXR5Q29uZmlnOiB7XG4gICAgICAgICAgICAgICAgY2xvdWRXYXRjaE1ldHJpY3NFbmFibGVkOiB0cnVlLFxuICAgICAgICAgICAgICAgIG1ldHJpY05hbWU6ICd3ZWJBQ0wnLFxuICAgICAgICAgICAgICAgIHNhbXBsZWRSZXF1ZXN0c0VuYWJsZWQ6IHRydWVcbiAgICAgICAgICAgIH0sXG4gICAgICAgICAgICBydWxlczogYXdzTWFuYWdlZEdyb3VwTmFtZXMubWFwKChpdGVtLCBpbmRleCkgPT4ge1xuICAgICAgICAgICAgICAgIHJldHVybiB3cmFwTWFuYWdlZFJ1bGVTZXQoaXRlbSwgJ0FXUycsIGluZGV4KVxuICAgICAgICAgICAgfSlcbiAgICAgICAgfTtcbiAgICB9XG5cbiAgICBwcml2YXRlIGFkZENvcnNPcHRpb25zKGFwaVJlc291cmNlOiBhcGlnYXRld2F5LklSZXNvdXJjZSkge1xuICAgICAgICBhcGlSZXNvdXJjZS5hZGRNZXRob2QoJ09QVElPTlMnLCBuZXcgYXBpZ2F0ZXdheS5Nb2NrSW50ZWdyYXRpb24oe1xuICAgICAgICAgICAgaW50ZWdyYXRpb25SZXNwb25zZXM6IFt7XG4gICAgICAgICAgICAgICAgc3RhdHVzQ29kZTogJzIwMCcsXG4gICAgICAgICAgICAgICAgcmVzcG9uc2VQYXJhbWV0ZXJzOiB7XG4gICAgICAgICAgICAgICAgICAgICdtZXRob2QucmVzcG9uc2UuaGVhZGVyLkFjY2Vzcy1Db250cm9sLUFsbG93LUhlYWRlcnMnOiBcIidDb250ZW50LVR5cGUsWC1BbXotRGF0ZSxBdXRob3JpemF0aW9uLFgtQXBpLUtleSxYLUFtei1TZWN1cml0eS1Ub2tlbidcIixcbiAgICAgICAgICAgICAgICAgICAgJ21ldGhvZC5yZXNwb25zZS5oZWFkZXIuQWNjZXNzLUNvbnRyb2wtQWxsb3ctT3JpZ2luJzogXCInKidcIixcbiAgICAgICAgICAgICAgICAgICAgJ21ldGhvZC5yZXNwb25zZS5oZWFkZXIuQWNjZXNzLUNvbnRyb2wtQWxsb3ctTWV0aG9kcyc6IFwiJ09QVElPTlMsUE9TVCdcIixcbiAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgfV0sXG4gICAgICAgICAgICBwYXNzdGhyb3VnaEJlaGF2aW9yOiBhcGlnYXRld2F5LlBhc3N0aHJvdWdoQmVoYXZpb3IuTkVWRVIsXG4gICAgICAgICAgICByZXF1ZXN0VGVtcGxhdGVzOiB7XG4gICAgICAgICAgICAgICAgXCJhcHBsaWNhdGlvbi9qc29uXCI6IFwie1xcXCJzdGF0dXNDb2RlXFxcIjogMjAwfVwiXG4gICAgICAgICAgICB9LFxuICAgICAgICB9KSwge1xuICAgICAgICAgICAgbWV0aG9kUmVzcG9uc2VzOiBbe1xuICAgICAgICAgICAgICAgIHN0YXR1c0NvZGU6ICcyMDAnLFxuICAgICAgICAgICAgICAgIHJlc3BvbnNlUGFyYW1ldGVyczoge1xuICAgICAgICAgICAgICAgICAgICAnbWV0aG9kLnJlc3BvbnNlLmhlYWRlci5BY2Nlc3MtQ29udHJvbC1BbGxvdy1IZWFkZXJzJzogdHJ1ZSxcbiAgICAgICAgICAgICAgICAgICAgJ21ldGhvZC5yZXNwb25zZS5oZWFkZXIuQWNjZXNzLUNvbnRyb2wtQWxsb3ctTWV0aG9kcyc6IHRydWUsXG4gICAgICAgICAgICAgICAgICAgICdtZXRob2QucmVzcG9uc2UuaGVhZGVyLkFjY2Vzcy1Db250cm9sLUFsbG93LU9yaWdpbic6IHRydWUsXG4gICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIH1dXG4gICAgICAgIH0pXG4gICAgfVxuXG4gICAgcHJpdmF0ZSBuYWdTdXBwcmVzc0lBTTUocm9sZTogaWFtLklSb2xlKSB7XG4gICAgICAgIE5hZ1N1cHByZXNzaW9ucy5hZGRSZXNvdXJjZVN1cHByZXNzaW9ucyhcbiAgICAgICAgICAgIHJvbGUsXG4gICAgICAgICAgICBbXG4gICAgICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgICAgICBpZDogJ0F3c1NvbHV0aW9ucy1JQU01JyxcbiAgICAgICAgICAgICAgICAgICAgcmVhc29uOiBgU3VwcHJlc3MgYWxsIEF3c1NvbHV0aW9ucy1JQU01IGZpbmRpbmdzLmAsXG4gICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgIF0sXG4gICAgICAgICAgICB0cnVlXG4gICAgICAgICk7XG4gICAgfVxuXG4gICAgcHJpdmF0ZSBuYWdTdXBwcmVzc0NPRzIocmVzb3VyY2U6IENvbnN0cnVjdCkge1xuICAgICAgICBOYWdTdXBwcmVzc2lvbnMuYWRkUmVzb3VyY2VTdXBwcmVzc2lvbnMoXG4gICAgICAgICAgICByZXNvdXJjZSxcbiAgICAgICAgICAgIFtcbiAgICAgICAgICAgICAgICB7XG4gICAgICAgICAgICAgICAgICAgIGlkOiAnQXdzU29sdXRpb25zLUNPRzInLFxuICAgICAgICAgICAgICAgICAgICByZWFzb246IGBTdXBwcmVzcyBhbGwgQXdzU29sdXRpb25zLUNPRzIgZmluZGluZ3MuYCxcbiAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgXSxcbiAgICAgICAgICAgIHRydWVcbiAgICAgICAgKTtcbiAgICB9XG59XG4iXX0=