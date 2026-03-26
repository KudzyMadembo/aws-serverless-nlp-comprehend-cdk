"use strict";
/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: MIT-0
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this
 * software and associated documentation files (the "Software"), to deal in the Software
 * without restriction, including without limitation the rights to use, copy, modify,
 * merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
 * PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
 * HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
 * OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 * SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PipelineSimplePattern = exports.ActionKind = void 0;
const cdk = require("aws-cdk-lib");
const codepipeline = require("aws-cdk-lib/aws-codepipeline");
const codepipeline_actions = require("aws-cdk-lib/aws-codepipeline-actions");
const codecommit = require("aws-cdk-lib/aws-codecommit");
const codebuild = require("aws-cdk-lib/aws-codebuild");
const iam = require("aws-cdk-lib/aws-iam");
const lambda = require("aws-cdk-lib/aws-lambda");
const targets = require("aws-cdk-lib/aws-events-targets");
const s3 = require("aws-cdk-lib/aws-s3");
const base_construct_1 = require("../base/base-construct");
const fs = require('fs');
const CDK_VER = '@2';
var ActionKindPrefix;
(function (ActionKindPrefix) {
    ActionKindPrefix["Source"] = "Source";
    ActionKindPrefix["Approve"] = "Approve";
    ActionKindPrefix["Build"] = "Build";
    // Deploy = 'Deploy' // not yet supported
})(ActionKindPrefix || (ActionKindPrefix = {}));
var ActionKind;
(function (ActionKind) {
    ActionKind["SourceCodeCommit"] = "SourceCodeCommit";
    ActionKind["SourceS3Bucket"] = "SourceS3Bucket";
    ActionKind["ApproveManual"] = "ApproveManual";
    ActionKind["BuildCodeBuild"] = "BuildCodeBuild";
    // DeployS3Bucket = 'DeployS3Bucket' // not yet supported
})(ActionKind = exports.ActionKind || (exports.ActionKind = {}));
class PipelineSimplePattern extends base_construct_1.BaseConstruct {
    constructor(scope, id, props) {
        super(scope, id, props);
        this.stageMap = new Map();
        const pipelineBaseName = props.pipelineName;
        const actionFlow = props.actionFlow;
        const configValid = this.validatePipelineConfig(pipelineBaseName, actionFlow);
        if (configValid) {
            this.codePipeline = new codepipeline.Pipeline(this, 'CICDPipeline', {
                pipelineName: `${this.projectPrefix}-${pipelineBaseName}`,
                enableKeyRotation: true
            });
            const buildPolicies = props.buildPolicies;
            for (const actionProps of actionFlow) {
                const actionKind = this.findEnumType(ActionKind, actionProps.Kind);
                if (actionProps.Enable) {
                    const success = this.registerAction(actionKind, actionProps, buildPolicies);
                    if (!success) {
                        break;
                    }
                }
            }
        }
        else {
            console.info("No source repository, or ActionFlow Config is wrong.");
            throw Error('PipelineConfig is wrong.');
        }
    }
    validatePipelineConfig(pipelineBaseName, actionFlow) {
        let valid = false;
        if (pipelineBaseName && pipelineBaseName.trim().length > 2) {
            if (actionFlow && actionFlow.length >= 2) {
                let haveSource = false;
                let haveOther = false;
                for (const [index, actionProps] of actionFlow.entries()) {
                    if (index == 0) {
                        const kind = this.findEnumType(ActionKind, actionProps.Kind);
                        if (actionProps.Enable && kind.startsWith(ActionKindPrefix.Source)) {
                            haveSource = true;
                        }
                    }
                    else {
                        if (actionProps.Enable) {
                            haveOther = true;
                            break;
                        }
                    }
                }
                if (haveSource && haveOther) {
                    valid = true;
                }
            }
        }
        return valid;
    }
    registerAction(actionKind, actionProps, buildPolicies) {
        let success = true;
        if (actionKind.startsWith(ActionKindPrefix.Source)) {
            if (actionKind == ActionKind.SourceCodeCommit) {
                const props = actionProps.Detail;
                const stage = this.addStage(actionProps.Stage);
                stage.addAction(this.createActionSourceCodeCommit(actionProps.Name, props, actionProps.Order));
            }
            else if (actionKind == ActionKind.SourceS3Bucket) {
                const props = actionProps.Detail;
                const stage = this.addStage(actionProps.Stage);
                stage.addAction(this.createActionSourceS3Bucket(actionProps.Name, props, actionProps.Order));
            }
            else {
                console.error('[ERROR] not supported SourceKind', actionProps.Kind);
                success = false;
            }
        }
        else if (actionKind.startsWith(ActionKindPrefix.Approve)) {
            if (actionKind == ActionKind.ApproveManual) {
                const props = actionProps.Detail;
                const stage = this.addStage(actionProps.Stage);
                stage.addAction(this.createActionApproveManual(actionProps.Name, props, actionProps.Order));
            }
            else {
                console.error('[ERROR] not supported ApproveKind', actionProps.Kind);
                success = false;
            }
        }
        else if (actionKind.startsWith(ActionKindPrefix.Build)) {
            if (actionKind == ActionKind.BuildCodeBuild) {
                const props = actionProps.Detail;
                const stage = this.addStage(actionProps.Stage);
                const action = this.createActionBuildCodeBuild(actionProps, props, buildPolicies);
                if (action) {
                    stage.addAction(action);
                    this.registerEventLambda(actionProps, action);
                }
                else {
                    console.error('[ERROR] fail to create build-action', actionProps.Name);
                    success = false;
                }
            }
            else {
                console.error('[ERROR] not supported BuildKind', actionProps.Kind);
                success = false;
            }
        }
        // } else if (actionType === ActionType.Deploy) {
        //     if (actionKind == ActionKind.DeployS3Bucket) {
        //         const props = actionProps.Detail as DeployKindS3BucketProps;
        //         const stage = this.addStage(actionProps.Stage);
        //         const action = this.createActionDeployS3Bucket(actionProps.Name, props, actionProps.Order);
        //         if (action) {
        //             stage.addAction(action);
        //             this.registerEventLambda(actionProps, action);
        //         } else {
        //             console.error('[ERROR] fail to create deploy-action', actionProps.Name);
        //             success = false;
        //         }
        //     } else {
        //         console.error('[ERROR] not supported DeployKind', actionProps.Kind);
        //         success = false;
        //     }
        // }
        return success;
    }
    addStage(stageName) {
        let stage = undefined;
        if (this.stageMap.has(stageName)) {
            stage = this.stageMap.get(stageName);
        }
        else {
            stage = this.codePipeline.addStage({ stageName: stageName });
            this.stageMap.set(stageName, stage);
        }
        return stage;
    }
    createActionSourceCodeCommit(actionName, props, runOrder) {
        const repo = codecommit.Repository.fromRepositoryName(this, 'CodeCommit-Repository', props.RepositoryName);
        this.sourceOutput = new codepipeline.Artifact('SourceOutput');
        const action = new codepipeline_actions.CodeCommitSourceAction({
            actionName: actionName,
            repository: repo,
            output: this.sourceOutput,
            branch: props.BranchName,
            codeBuildCloneOutput: true,
            runOrder: runOrder
        });
        return action;
    }
    createActionSourceS3Bucket(actionName, props, runOrder) {
        const bucket = s3.Bucket.fromBucketAttributes(this, `${actionName}SourceS3Bucket`, {
            bucketName: props.BucketName,
            account: props.Account,
            region: props.Region
        });
        this.sourceOutput = new codepipeline.Artifact('SourceOutput');
        const action = new codepipeline_actions.S3SourceAction({
            actionName: actionName,
            bucket,
            bucketKey: props.BucketKey,
            output: this.sourceOutput,
            runOrder: runOrder
        });
        return action;
    }
    createActionApproveManual(actionName, props, runOrder) {
        return new codepipeline_actions.ManualApprovalAction({
            actionName: actionName,
            additionalInformation: props.Description,
            runOrder: runOrder,
        });
    }
    createActionBuildCodeBuild(actionProps, buildProps, buildPolicies) {
        var _a;
        let appConfig = JSON.parse(fs.readFileSync(buildProps.AppConfigFile).toString());
        let buildSpec = undefined;
        const assumeRoleEnable = buildProps.BuildAssumeRoleArn ? true : false;
        if (buildProps.BuildCommands && buildProps.BuildCommands.length > 0) {
            buildSpec = this.createBuildSpecUsingCommands(buildProps.BuildCommands, assumeRoleEnable);
        }
        else if (buildProps.BuildDeployStacks && buildProps.BuildDeployStacks.StackNameList.length > 0) {
            buildSpec = this.createBuildSpecUsingStackName(buildProps.BuildDeployStacks, assumeRoleEnable);
        }
        else if (buildProps.BuildSpecFile && buildProps.BuildSpecFile.length > 3) {
            buildSpec = codebuild.BuildSpec.fromSourceFilename(buildProps.BuildSpecFile);
        }
        else {
            console.error('[ERROR] not supported CodeBuild - BuildSpecType');
        }
        let buildAction = undefined;
        if (buildSpec) {
            let project = new codebuild.PipelineProject(this, `${actionProps.Stage}-${actionProps.Name}-Project`, {
                environment: {
                    buildImage: codebuild.LinuxBuildImage.STANDARD_5_0,
                    computeType: codebuild.ComputeType.MEDIUM,
                    privileged: true,
                },
                environmentVariables: {
                    ACCOUNT: { value: `${appConfig.Project.Account}` },
                    REGION: { value: `${appConfig.Project.Region}` },
                    PROJECT_NAME: { value: `${appConfig.Project.Name}` },
                    PROJECT_STAGE: { value: `${appConfig.Project.Stage}` },
                    PROJECT_PREFIX: { value: `${this.projectPrefix}` },
                    APP_CONFIG: { value: buildProps.AppConfigFile },
                    ASSUME_ROLE_ARN: { value: buildProps.BuildAssumeRoleArn ? buildProps.BuildAssumeRoleArn : '' },
                    ON_PIPELINE: { value: 'YES' }
                },
                buildSpec: buildSpec,
                timeout: cdk.Duration.minutes(60)
            });
            project.addToRolePolicy(this.getDeployCommonPolicy());
            if (buildPolicies) {
                buildPolicies.forEach(policy => project.addToRolePolicy(policy));
            }
            else {
                (_a = project.role) === null || _a === void 0 ? void 0 : _a.addManagedPolicy(iam.ManagedPolicy.fromAwsManagedPolicyName('AdministratorAccess'));
            }
            // this.buildOutput = new codepipeline.Artifact(`${actionProps.Name}BuildOutput`);
            buildAction = new codepipeline_actions.CodeBuildAction({
                actionName: actionProps.Name,
                project,
                input: this.sourceOutput,
                // outputs: [this.buildOutput],
                runOrder: actionProps.Order
            });
        }
        return buildAction;
    }
    createBuildSpecUsingCommands(buildCommands, assumeRoleEnable) {
        const buildSpec = codebuild.BuildSpec.fromObject({
            version: "0.2",
            phases: {
                install: {
                    // https://docs.aws.amazon.com/codebuild/latest/userguide/runtime-versions.html
                    'runtime-versions': {
                        nodejs: 14
                    },
                    commands: this.createInstallCommands(assumeRoleEnable, false)
                },
                pre_build: {
                    commands: [
                        'pwd',
                        'ls -l'
                    ]
                },
                build: {
                    commands: buildCommands
                },
                post_build: {
                    commands: [
                        'pwd',
                        'ls -l'
                    ]
                }
            },
            artifacts: {
                files: [
                    '**/*'
                ],
                'exclude-paths': [
                    'cdk.out/',
                    'node_modules/',
                    '.git/'
                ]
            }
        });
        return buildSpec;
    }
    // https://docs.aws.amazon.com/codebuild/latest/userguide/build-spec-ref.html
    createBuildSpecUsingStackName(props, assumeRoleEnable) {
        const cdkDeployStacksCommands = props.StackNameList.map(stackName => {
            const args = stackName.trim().split(' ');
            const pureStackName = args[0];
            args[0] = `cdk deploy *${pureStackName}* --require-approval never`;
            return args.join(' ');
        });
        const buildSpec = codebuild.BuildSpec.fromObject({
            version: "0.2",
            phases: {
                install: {
                    'runtime-versions': {
                        nodejs: 14
                    },
                    commands: this.createInstallCommands(assumeRoleEnable, true)
                },
                pre_build: {
                    commands: props.PreCommands
                },
                build: {
                    commands: cdkDeployStacksCommands
                },
                post_build: {
                    commands: props.PostCommands
                }
            },
            artifacts: {
                files: [
                    '**/*'
                ],
                'exclude-paths': [
                    'cdk.out/',
                    'node_modules/',
                    '.git/'
                ]
            }
        });
        return buildSpec;
    }
    createActionDeployS3Bucket(actionName, props, runOrder) {
        const bucket = s3.Bucket.fromBucketAttributes(this, `${actionName}DeployS3Bucket`, {
            bucketName: props.BucketName,
            account: props.Account,
            region: props.Region
        });
        const action = new codepipeline_actions.S3DeployAction({
            actionName: actionName,
            input: this.buildOutput,
            bucket
        });
        return action;
    }
    createInstallCommands(assumeRoleEnable, setupEnable) {
        let commands = [];
        const assumeRoleCommands = [
            'creds=$(mktemp -d)/creds.json',
            'aws sts assume-role --role-arn $ASSUME_ROLE_ARN --role-session-name assume_role > $creds',
            `export AWS_ACCESS_KEY_ID=$(cat $creds | grep "AccessKeyId" | cut -d '"' -f 4)`,
            `export AWS_SECRET_ACCESS_KEY=$(cat $creds | grep "SecretAccessKey" | cut -d '"' -f 4)`,
            `export AWS_SESSION_TOKEN=$(cat $creds | grep "SessionToken" | cut -d '"' -f 4)`,
        ];
        const setupInstallCommands = [
            `npm install -g aws-cdk${CDK_VER}`,
            'npm install'
        ];
        if (assumeRoleEnable) {
            commands = commands.concat(assumeRoleCommands);
        }
        if (setupEnable) {
            commands = commands.concat(setupInstallCommands);
        }
        return commands;
    }
    getDeployCommonPolicy() {
        const statement = new iam.PolicyStatement();
        statement.addActions("cloudformation:*", "lambda:*", "s3:*", "ssm:*", "iam:PassRole", "kms:*", "events:*", "sts:AssumeRole");
        statement.addResources("*");
        return statement;
    }
    registerEventLambda(actionProps, action) {
        if (actionProps.EventStateLambda
            && actionProps.EventStateLambda.CodePath && actionProps.EventStateLambda.CodePath.length > 0
            && actionProps.EventStateLambda.Handler && actionProps.EventStateLambda.Handler.length > 0) {
            action === null || action === void 0 ? void 0 : action.onStateChange(`${actionProps.Stage}-${actionProps.Name}-EventState`, new targets.LambdaFunction(this.createEventStateLambda(`${actionProps.Stage}-${actionProps.Name}-EventStateLambda`, actionProps.EventStateLambda)));
        }
    }
    createEventStateLambda(baseName, props) {
        const func = new lambda.Function(this, baseName, {
            functionName: `${this.projectPrefix}-${baseName}`,
            runtime: new lambda.Runtime(props.Runtime),
            code: lambda.Code.fromAsset(props.CodePath),
            handler: props.Handler
        });
        return func;
    }
}
exports.PipelineSimplePattern = PipelineSimplePattern;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicGlwZWxpbmUtc2ltcGxlLXBhdHRlcm4uanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyJwaXBlbGluZS1zaW1wbGUtcGF0dGVybi50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiO0FBQ0E7Ozs7Ozs7Ozs7Ozs7Ozs7R0FnQkc7OztBQUVILG1DQUFtQztBQUVuQyw2REFBNkQ7QUFDN0QsNkVBQTZFO0FBQzdFLHlEQUF5RDtBQUN6RCx1REFBdUQ7QUFDdkQsMkNBQTJDO0FBQzNDLGlEQUFpRDtBQUNqRCwwREFBMEQ7QUFDMUQseUNBQXlDO0FBRXpDLDJEQUE2RTtBQUc3RSxNQUFNLEVBQUUsR0FBRyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUM7QUFFekIsTUFBTSxPQUFPLEdBQUcsSUFBSSxDQUFDO0FBZXJCLElBQUssZ0JBS0o7QUFMRCxXQUFLLGdCQUFnQjtJQUNqQixxQ0FBaUIsQ0FBQTtJQUNqQix1Q0FBbUIsQ0FBQTtJQUNuQixtQ0FBZSxDQUFBO0lBQ2YseUNBQXlDO0FBQzdDLENBQUMsRUFMSSxnQkFBZ0IsS0FBaEIsZ0JBQWdCLFFBS3BCO0FBRUQsSUFBWSxVQU1YO0FBTkQsV0FBWSxVQUFVO0lBQ2xCLG1EQUFxQyxDQUFBO0lBQ3JDLCtDQUFpQyxDQUFBO0lBQ2pDLDZDQUErQixDQUFBO0lBQy9CLCtDQUFpQyxDQUFBO0lBQ2pDLHlEQUF5RDtBQUM3RCxDQUFDLEVBTlcsVUFBVSxHQUFWLGtCQUFVLEtBQVYsa0JBQVUsUUFNckI7QUFpREQsTUFBYSxxQkFBc0IsU0FBUSw4QkFBYTtJQU9wRCxZQUFZLEtBQWdCLEVBQUUsRUFBVSxFQUFFLEtBQWlDO1FBQ3ZFLEtBQUssQ0FBQyxLQUFLLEVBQUUsRUFBRSxFQUFFLEtBQUssQ0FBQyxDQUFDO1FBSHBCLGFBQVEsR0FBcUMsSUFBSSxHQUFHLEVBQUUsQ0FBQztRQUszRCxNQUFNLGdCQUFnQixHQUFXLEtBQUssQ0FBQyxZQUFZLENBQUM7UUFDcEQsTUFBTSxVQUFVLEdBQWtCLEtBQUssQ0FBQyxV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QUFnQixDQUFDLFFBQVEsSUFBSSxXQUFXLENBQUMsZ0JBQWdCLENBQUMsUUFBUSxDQUFDLE1BQU0sR0FBRyxDQUFDO2VBQ3pGLFdBQVcsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLElBQUksV0FBVyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sQ0FBQyxNQUFNLEdBQUcsQ0FBQyxFQUFFO1lBRTVGLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxhQUFhLENBQ2pCLEdBQUcsV0FBVyxDQUFDLEtBQUssSUFBSSxXQUFXLENBQUMsSUFBSSxhQUFhLEVBQ3JELElBQUksT0FBTyxDQUFDLGNBQWMsQ0FBQyxJQUFJLENBQUMsc0JBQXNCLENBQUMsR0FBRyxXQUFXLENBQUMsS0FBSyxJQUFJLFdBQVcsQ0FBQyxJQUFJLG1CQUFtQixFQUM5RyxXQUFXLENBQUMsZ0JBQWdCLENBQUMsQ0FBQyxFQUFFO1NBQzNDO0lBQ0wsQ0FBQztJQUVPLHNCQUFzQixDQUFDLFFBQWdCLEVBQUUsS0FBNEI7UUFDekUsTUFBTSxJQUFJLEdBQUcsSUFBSSxNQUFNLENBQUMsUUFBUSxDQUFDLElBQUksRUFBRSxRQUFRLEVBQUU7WUFDN0MsWUFBWSxFQUFFLEdBQUcsSUFBSSxDQUFDLGFBQWEsSUFBSSxRQUFRLEVBQUU7WUFDakQsT0FBTyxFQUFFLElBQUksTUFBTSxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDO1lBQzFDLElBQUksRUFBRSxNQUFNLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxLQUFLLENBQUMsUUFBUSxDQUFDO1lBQzNDLE9BQU8sRUFBRSxLQUFLLENBQUMsT0FBTztTQUN6QixDQUFDLENBQUE7UUFFRixPQUFPLElBQUksQ0FBQztJQUNoQixDQUFDO0NBQ0o7QUFyYUQsc0RBcWFDIiwic291cmNlc0NvbnRlbnQiOlsiXG4vKlxuICogQ29weXJpZ2h0IEFtYXpvbi5jb20sIEluYy4gb3IgaXRzIGFmZmlsaWF0ZXMuIEFsbCBSaWdodHMgUmVzZXJ2ZWQuXG4gKiBTUERYLUxpY2Vuc2UtSWRlbnRpZmllcjogTUlULTBcbiAqXG4gKiBQZXJtaXNzaW9uIGlzIGhlcmVieSBncmFudGVkLCBmcmVlIG9mIGNoYXJnZSwgdG8gYW55IHBlcnNvbiBvYnRhaW5pbmcgYSBjb3B5IG9mIHRoaXNcbiAqIHNvZnR3YXJlIGFuZCBhc3NvY2lhdGVkIGRvY3VtZW50YXRpb24gZmlsZXMgKHRoZSBcIlNvZnR3YXJlXCIpLCB0byBkZWFsIGluIHRoZSBTb2Z0d2FyZVxuICogd2l0aG91dCByZXN0cmljdGlvbiwgaW5jbHVkaW5nIHdpdGhvdXQgbGltaXRhdGlvbiB0aGUgcmlnaHRzIHRvIHVzZSwgY29weSwgbW9kaWZ5LFxuICogbWVyZ2UsIHB1Ymxpc2gsIGRpc3RyaWJ1dGUsIHN1YmxpY2Vuc2UsIGFuZC9vciBzZWxsIGNvcGllcyBvZiB0aGUgU29mdHdhcmUsIGFuZCB0b1xuICogcGVybWl0IHBlcnNvbnMgdG8gd2hvbSB0aGUgU29mdHdhcmUgaXMgZnVybmlzaGVkIHRvIGRvIHNvLlxuICpcbiAqIFRIRSBTT0ZUV0FSRSBJUyBQUk9WSURFRCBcIkFTIElTXCIsIFdJVEhPVVQgV0FSUkFOVFkgT0YgQU5ZIEtJTkQsIEVYUFJFU1MgT1IgSU1QTElFRCxcbiAqIElOQ0xVRElORyBCVVQgTk9UIExJTUlURUQgVE8gVEhFIFdBUlJBTlRJRVMgT0YgTUVSQ0hBTlRBQklMSVRZLCBGSVRORVNTIEZPUiBBXG4gKiBQQVJUSUNVTEFSIFBVUlBPU0UgQU5EIE5PTklORlJJTkdFTUVOVC4gSU4gTk8gRVZFTlQgU0hBTEwgVEhFIEFVVEhPUlMgT1IgQ09QWVJJR0hUXG4gKiBIT0xERVJTIEJFIExJQUJMRSBGT1IgQU5ZIENMQUlNLCBEQU1BR0VTIE9SIE9USEVSIExJQUJJTElUWSwgV0hFVEhFUiBJTiBBTiBBQ1RJT05cbiAqIE9GIENPTlRSQUNULCBUT1JUIE9SIE9USEVSV0lTRSwgQVJJU0lORyBGUk9NLCBPVVQgT0YgT1IgSU4gQ09OTkVDVElPTiBXSVRIIFRIRVxuICogU09GVFdBUkUgT1IgVEhFIFVTRSBPUiBPVEhFUiBERUFMSU5HUyBJTiBUSEUgU09GVFdBUkUuXG4gKi9cblxuaW1wb3J0ICogYXMgY2RrIGZyb20gJ2F3cy1jZGstbGliJztcbmltcG9ydCB7IENvbnN0cnVjdCB9IGZyb20gJ2NvbnN0cnVjdHMnO1xuaW1wb3J0ICogYXMgY29kZXBpcGVsaW5lIGZyb20gJ2F3cy1jZGstbGliL2F3cy1jb2RlcGlwZWxpbmUnO1xuaW1wb3J0ICogYXMgY29kZXBpcGVsaW5lX2FjdGlvbnMgZnJvbSAnYXdzLWNkay1saWIvYXdzLWNvZGVwaXBlbGluZS1hY3Rpb25zJztcbmltcG9ydCAqIGFzIGNvZGVjb21taXQgZnJvbSAnYXdzLWNkay1saWIvYXdzLWNvZGVjb21taXQnO1xuaW1wb3J0ICogYXMgY29kZWJ1aWxkIGZyb20gJ2F3cy1jZGstbGliL2F3cy1jb2RlYnVpbGQnO1xuaW1wb3J0ICogYXMgaWFtIGZyb20gJ2F3cy1jZGstbGliL2F3cy1pYW0nO1xuaW1wb3J0ICogYXMgbGFtYmRhIGZyb20gJ2F3cy1jZGstbGliL2F3cy1sYW1iZGEnO1xuaW1wb3J0ICogYXMgdGFyZ2V0cyBmcm9tICdhd3MtY2RrLWxpYi9hd3MtZXZlbnRzLXRhcmdldHMnO1xuaW1wb3J0ICogYXMgczMgZnJvbSAnYXdzLWNkay1saWIvYXdzLXMzJztcblxuaW1wb3J0IHsgQmFzZUNvbnN0cnVjdCwgQ29uc3RydWN0Q29tbW9uUHJvcHMgfSBmcm9tICcuLi9iYXNlL2Jhc2UtY29uc3RydWN0JztcbmltcG9ydCB7IEFwcENvbmZpZyB9IGZyb20gJy4uLy4uL2FwcC1jb25maWcnO1xuXG5jb25zdCBmcyA9IHJlcXVpcmUoJ2ZzJyk7XG5cbmNvbnN0IENES19WRVIgPSAnQDInO1xuXG5leHBvcnQgaW50ZXJmYWNlIFBpcGVsaW5lU2ltcGxlUGF0dGVyblByb3BzIGV4dGVuZHMgQ29uc3RydWN0Q29tbW9uUHJvcHMge1xuICAgIHBpcGVsaW5lTmFtZTogc3RyaW5nO1xuICAgIGFjdGlvbkZsb3c6IEFjdGlvblByb3BzW107XG4gICAgYnVpbGRQb2xpY2llcz86IGlhbS5Qb2xpY3lTdGF0ZW1lbnRbXTtcbn1cblxuZXhwb3J0IGludGVyZmFjZSBFdmVudFN0YXRlTGFtYmRhUHJvcHMge1xuICAgIEZ1bmN0aW9uTmFtZT86IHN0cmluZztcbiAgICBDb2RlUGF0aDogc3RyaW5nO1xuICAgIFJ1bnRpbWU6IHN0cmluZyxcbiAgICBIYW5kbGVyOiBzdHJpbmc7XG59XG5cbmVudW0gQWN0aW9uS2luZFByZWZpeCB7XG4gICAgU291cmNlID0gJ1NvdXJjZScsXG4gICAgQXBwcm92ZSA9ICdBcHByb3ZlJyxcbiAgICBCdWlsZCA9ICdCdWlsZCcsXG4gICAgLy8gRGVwbG95ID0gJ0RlcGxveScgLy8gbm90IHlldCBzdXBwb3J0ZWRcbn1cblxuZXhwb3J0IGVudW0gQWN0aW9uS2luZCB7XG4gICAgU291cmNlQ29kZUNvbW1pdCA9ICdTb3VyY2VDb2RlQ29tbWl0JyxcbiAgICBTb3VyY2VTM0J1Y2tldCA9ICdTb3VyY2VTM0J1Y2tldCcsXG4gICAgQXBwcm92ZU1hbnVhbCA9ICdBcHByb3ZlTWFudWFsJyxcbiAgICBCdWlsZENvZGVCdWlsZCA9ICdCdWlsZENvZGVCdWlsZCcsXG4gICAgLy8gRGVwbG95UzNCdWNrZXQgPSAnRGVwbG95UzNCdWNrZXQnIC8vIG5vdCB5ZXQgc3VwcG9ydGVkXG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgQWN0aW9uUHJvcHMge1xuICAgIE5hbWU6IHN0cmluZztcbiAgICBLaW5kOiBBY3Rpb25LaW5kO1xuICAgIFN0YWdlOiBzdHJpbmc7XG4gICAgRW5hYmxlOiBib29sZWFuO1xuICAgIE9yZGVyPzogbnVtYmVyO1xuICAgIEV2ZW50U3RhdGVMYW1iZGE/OiBFdmVudFN0YXRlTGFtYmRhUHJvcHM7XG4gICAgRGV0YWlsOiBTb3VyY2VLaW5kQ29kZUNvbW1pdFByb3BzIHwgQXBwcm92ZUtpbmRNYW51YWxQcm9wcyB8IEJ1aWxkS2luZENvZGVCdWlsZFByb3BzIHwgRGVwbG95S2luZFMzQnVja2V0UHJvcHM7XG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgU291cmNlS2luZENvZGVDb21taXRQcm9wcyB7XG4gICAgUmVwb3NpdG9yeU5hbWU6IHN0cmluZztcbiAgICBCcmFuY2hOYW1lOiBzdHJpbmc7XG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgU291cmNlS2luZFMzQnVja2V0UHJvcHMge1xuICAgIEJ1Y2tldE5hbWU6IHN0cmluZztcbiAgICBCdWNrZXRLZXk6IHN0cmluZztcbiAgICBBY2NvdW50Pzogc3RyaW5nO1xuICAgIFJlZ2lvbj86IHN0cmluZztcbn1cblxuZXhwb3J0IGludGVyZmFjZSBBcHByb3ZlS2luZE1hbnVhbFByb3BzIHtcbiAgICBEZXNjcmlwdGlvbj86IHN0cmluZztcbn1cblxuZXhwb3J0IGludGVyZmFjZSBCdWlsZERlcGxveVN0YWNrc1Byb3BzIHtcbiAgICBQcmVDb21tYW5kcz86IHN0cmluZ1tdO1xuICAgIFN0YWNrTmFtZUxpc3Q6IHN0cmluZ1tdO1xuICAgIFBvc3RDb21tYW5kcz86IHN0cmluZ1tdO1xufVxuXG5leHBvcnQgaW50ZXJmYWNlIEJ1aWxkS2luZENvZGVCdWlsZFByb3BzIHtcbiAgICBBcHBDb25maWdGaWxlOiBzdHJpbmc7XG4gICAgQnVpbGRDb21tYW5kcz86IHN0cmluZ1tdO1xuICAgIEJ1aWxkU3BlY0ZpbGU/OiBzdHJpbmc7XG4gICAgQnVpbGRBc3N1bWVSb2xlQXJuPzogc3RyaW5nO1xuICAgIEJ1aWxkRGVwbG95U3RhY2tzPzogQnVpbGREZXBsb3lTdGFja3NQcm9wcztcbn1cblxuZXhwb3J0IGludGVyZmFjZSBEZXBsb3lLaW5kUzNCdWNrZXRQcm9wcyB7XG4gICAgQnVja2V0TmFtZTogc3RyaW5nO1xuICAgIEFjY291bnQ/OiBzdHJpbmc7XG4gICAgUmVnaW9uPzogc3RyaW5nO1xufVxuXG5cbmV4cG9ydCBjbGFzcyBQaXBlbGluZVNpbXBsZVBhdHRlcm4gZXh0ZW5kcyBCYXNlQ29uc3RydWN0IHtcbiAgICBwdWJsaWMgY29kZVBpcGVsaW5lOiBjb2RlcGlwZWxpbmUuUGlwZWxpbmU7XG5cbiAgICBwcml2YXRlIHNvdXJjZU91dHB1dDogY29kZXBpcGVsaW5lLkFydGlmYWN0O1xuICAgIHByaXZhdGUgYnVpbGRPdXRwdXQ6IGNvZGVwaXBlbGluZS5BcnRpZmFjdDtcbiAgICBwcml2YXRlIHN0YWdlTWFwOiBNYXA8c3RyaW5nLCBjb2RlcGlwZWxpbmUuSVN0YWdlPiA9IG5ldyBNYXAoKTtcblxuICAgIGNvbnN0cnVjdG9yKHNjb3BlOiBDb25zdHJ1Y3QsIGlkOiBzdHJpbmcsIHByb3BzOiBQaXBlbGluZVNpbXBsZVBhdHRlcm5Qcm9wcykge1xuICAgICAgICBzdXBlcihzY29wZSwgaWQsIHByb3BzKTtcblxuICAgICAgICBjb25zdCBwaXBlbGluZUJhc2VOYW1lOiBzdHJpbmcgPSBwcm9wcy5waXBlbGluZU5hbWU7XG4gICAgICAgIGNvbnN0IGFjdGlvbkZsb3c6IEFjdGlvblByb3BzW10gPSBwcm9wcy5hY3Rpb25GbG93O1xuICAgICAgICBjb25zdCBjb25maWdWYWxpZCA9IHRoaXMudmFsaWRhdGVQaXBlbGluZUNvbmZpZyhwaXBlbGluZUJhc2VOYW1lLCBhY3Rpb25GbG93KTtcblxuICAgICAgICBpZiAoY29uZmlnVmFsaWQpIHtcbiAgICAgICAgICAgIHRoaXMuY29kZVBpcGVsaW5lID0gbmV3IGNvZGVwaXBlbGluZS5QaXBlbGluZSh0aGlzLCAnQ0lDRFBpcGVsaW5lJywge1xuICAgICAgICAgICAgICAgIHBpcGVsaW5lTmFtZTogYCR7dGhpcy5wcm9qZWN0UHJlZml4fS0ke3BpcGVsaW5lQmFzZU5hbWV9YCxcbiAgICAgICAgICAgICAgICBlbmFibGVLZXlSb3RhdGlvbjogdHJ1ZVxuICAgICAgICAgICAgfSk7XG5cbiAgICAgICAgICAgIGNvbnN0IGJ1aWxkUG9saWNpZXM6IGlhbS5Qb2xpY3lTdGF0ZW1lbnRbXSB8IHVuZGVmaW5lZCA9IHByb3BzLmJ1aWxkUG9saWNpZXM7XG4gICAgICAgICAgICBmb3IgKGNvbnN0IGFjdGlvblByb3BzIG9mIGFjdGlvbkZsb3cpIHtcbiAgICAgICAgICAgICAgICBjb25zdCBhY3Rpb25LaW5kOiBBY3Rpb25LaW5kID0gdGhpcy5maW5kRW51bVR5cGUoQWN0aW9uS2luZCwgYWN0aW9uUHJvcHMuS2luZCk7XG5cbiAgICAgICAgICAgICAgICBpZiAoYWN0aW9uUHJvcHMuRW5hYmxlKSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHN1Y2Nlc3MgPSB0aGlzLnJlZ2lzdGVyQWN0aW9uKGFjdGlvbktpbmQsIGFjdGlvblByb3BzLCBidWlsZFBvbGljaWVzKTtcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFzdWNjZXNzKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBicmVhaztcbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cblxuICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgY29uc29sZS5pbmZvKFwiTm8gc291cmNlIHJlcG9zaXRvcnksIG9yIEFjdGlvbkZsb3cgQ29uZmlnIGlzIHdyb25nLlwiKTtcbiAgICAgICAgICAgIHRocm93IEVycm9yKCdQaXBlbGluZUNvbmZpZyBpcyB3cm9uZy4nKTtcbiAgICAgICAgfVxuICAgIH1cblxuICAgIHByaXZhdGUgdmFsaWRhdGVQaXBlbGluZUNvbmZpZyhwaXBlbGluZUJhc2VOYW1lOiBzdHJpbmcsIGFjdGlvbkZsb3c6IEFjdGlvblByb3BzW10pOiBib29sZWFuIHtcbiAgICAgICAgbGV0IHZhbGlkID0gZmFsc2U7XG5cbiAgICAgICAgaWYgKHBpcGVsaW5lQmFzZU5hbWUgJiYgcGlwZWxpbmVCYXNlTmFtZS50cmltKCkubGVuZ3RoID4gMikge1xuICAgICAgICAgICAgaWYgKGFjdGlvbkZsb3cgJiYgYWN0aW9uRmxvdy5sZW5ndGggPj0gMikge1xuICAgICAgICAgICAgICAgIGxldCBoYXZlU291cmNlID0gZmFsc2U7XG4gICAgICAgICAgICAgICAgbGV0IGhhdmVPdGhlciA9IGZhbHNlO1xuXG4gICAgICAgICAgICAgICAgZm9yIChjb25zdCBbaW5kZXgsIGFjdGlvblByb3BzXSBvZiBhY3Rpb25GbG93LmVudHJpZXMoKSkge1xuICAgICAgICAgICAgICAgICAgICBpZiAoaW5kZXggPT0gMCkge1xuICAgICAgICAgICAgICAgICAgICAgICAgY29uc3Qga2luZCA9IHRoaXMuZmluZEVudW1UeXBlKEFjdGlvbktpbmQsIGFjdGlvblByb3BzLktpbmQpO1xuICAgICAgICAgICAgICAgICAgICAgICAgaWYgKGFjdGlvblByb3BzLkVuYWJsZSAmJiBraW5kLnN0YXJ0c1dpdGgoQWN0aW9uS2luZFByZWZpeC5Tb3VyY2UpKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgaGF2ZVNvdXJjZSA9IHRydWU7XG4gICAgICAgICAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgICAgICBpZiAoYWN0aW9uUHJvcHMuRW5hYmxlKSB7XG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgaGF2ZU90aGVyID0gdHJ1ZTtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBicmVhaztcbiAgICAgICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIH1cblxuICAgICAgICAgICAgICAgIGlmIChoYXZlU291cmNlICYmIGhhdmVPdGhlcikge1xuICAgICAgICAgICAgICAgICAgICB2YWxpZCA9IHRydWU7XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICB9XG5cbiAgICAgICAgcmV0dXJuIHZhbGlkO1xuICAgIH1cblxuICAgIHByaXZhdGUgcmVnaXN0ZXJBY3Rpb24oYWN0aW9uS2luZDogQWN0aW9uS2luZCwgYWN0aW9uUHJvcHM6IEFjdGlvblByb3BzLCBidWlsZFBvbGljaWVzPzogaWFtLlBvbGljeVN0YXRlbWVudFtdKTogYm9vbGVhbiB7XG4gICAgICAgIGxldCBzdWNjZXNzID0gdHJ1ZTtcblxuICAgICAgICBpZiAoYWN0aW9uS2luZC5zdGFydHNXaXRoKEFjdGlvbktpbmRQcmVmaXguU291cmNlKSkge1xuICAgICAgICAgICAgaWYgKGFjdGlvbktpbmQgPT0gQWN0aW9uS2luZC5Tb3VyY2VDb2RlQ29tbWl0KSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcHJvcHMgPSBhY3Rpb25Qcm9wcy5EZXRhaWwgYXMgU291cmNlS2luZENvZGVDb21taXRQcm9wcztcbiAgICAgICAgICAgICAgICBjb25zdCBzdGFnZSA9IHRoaXMuYWRkU3RhZ2UoYWN0aW9uUHJvcHMuU3RhZ2UpO1xuXG4gICAgICAgICAgICAgICAgc3RhZ2UuYWRkQWN0aW9uKHRoaXMuY3JlYXRlQWN0aW9uU291cmNlQ29kZUNvbW1pdChhY3Rpb25Qcm9wcy5OYW1lLCBwcm9wcywgYWN0aW9uUHJvcHMuT3JkZXIpKTtcbiAgICAgICAgICAgIH0gZWxzZSBpZiAoYWN0aW9uS2luZCA9PSBBY3Rpb25LaW5kLlNvdXJjZVMzQnVja2V0KSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcHJvcHMgPSBhY3Rpb25Qcm9wcy5EZXRhaWwgYXMgU291cmNlS2luZFMzQnVja2V0UHJvcHM7XG4gICAgICAgICAgICAgICAgY29uc3Qgc3RhZ2UgPSB0aGlzLmFkZFN0YWdlKGFjdGlvblByb3BzLlN0YWdlKTtcblxuICAgICAgICAgICAgICAgIHN0YWdlLmFkZEFjdGlvbih0aGlzLmNyZWF0ZUFjdGlvblNvdXJjZVMzQnVja2V0KGFjdGlvblByb3BzLk5hbWUsIHByb3BzLCBhY3Rpb25Qcm9wcy5PcmRlcikpO1xuICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICBjb25zb2xlLmVycm9yKCdbRVJST1JdIG5vdCBzdXBwb3J0ZWQgU291cmNlS2luZCcsIGFjdGlvblByb3BzLktpbmQpO1xuICAgICAgICAgICAgICAgIHN1Y2Nlc3MgPSBmYWxzZTtcbiAgICAgICAgICAgIH1cbiAgICAgICAgfSBlbHNlIGlmIChhY3Rpb25LaW5kLnN0YXJ0c1dpdGgoQWN0aW9uS2luZFByZWZpeC5BcHByb3ZlKSkge1xuICAgICAgICAgICAgaWYgKGFjdGlvbktpbmQgPT0gQWN0aW9uS2luZC5BcHByb3ZlTWFudWFsKSB7XG4gICAgICAgICAgICAgICAgY29uc3QgcHJvcHMgPSBhY3Rpb25Qcm9wcy5EZXRhaWwgYXMgQXBwcm92ZUtpbmRNYW51YWxQcm9wcztcbiAgICAgICAgICAgICAgICBjb25zdCBzdGFnZSA9IHRoaXMuYWRkU3RhZ2UoYWN0aW9uUHJvcHMuU3RhZ2UpO1xuXG4gICAgICAgICAgICAgICAgc3RhZ2UuYWRkQWN0aW9uKHRoaXMuY3JlYXRlQWN0aW9uQXBwcm92ZU1hbnVhbChhY3Rpb25Qcm9wcy5OYW1lLCBwcm9wcywgYWN0aW9uUHJvcHMuT3JkZXIpKTtcbiAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgY29uc29sZS5lcnJvcignW0VSUk9SXSBub3Qgc3VwcG9ydGVkIEFwcHJvdmVLaW5kJywgYWN0aW9uUHJvcHMuS2luZCk7XG4gICAgICAgICAgICAgICAgc3VjY2VzcyA9IGZhbHNlO1xuICAgICAgICAgICAgfVxuICAgICAgICB9IGVsc2UgaWYgKGFjdGlvbktpbmQuc3RhcnRzV2l0aChBY3Rpb25LaW5kUHJlZml4LkJ1aWxkKSkge1xuICAgICAgICAgICAgaWYgKGFjdGlvbktpbmQgPT0gQWN0aW9uS2luZC5CdWlsZENvZGVCdWlsZCkge1xuICAgICAgICAgICAgICAgIGNvbnN0IHByb3BzID0gYWN0aW9uUHJvcHMuRGV0YWlsIGFzIEJ1aWxkS2luZENvZGVCdWlsZFByb3BzO1xuICAgICAgICAgICAgICAgIGNvbnN0IHN0YWdlID0gdGhpcy5hZGRTdGFnZShhY3Rpb25Qcm9wcy5TdGFnZSk7XG4gICAgICAgICAgICAgICAgY29uc3QgYWN0aW9uID0gdGhpcy5jcmVhdGVBY3Rpb25CdWlsZENvZGVCdWlsZChhY3Rpb25Qcm9wcywgcHJvcHMsIGJ1aWxkUG9saWNpZXMpO1xuXG4gICAgICAgICAgICAgICAgaWYgKGFjdGlvbikge1xuICAgICAgICAgICAgICAgICAgICBzdGFnZS5hZGRBY3Rpb24oYWN0aW9uKTtcbiAgICAgICAgICAgICAgICAgICAgdGhpcy5yZWdpc3RlckV2ZW50TGFtYmRhKGFjdGlvblByb3BzLCBhY3Rpb24pO1xuICAgICAgICAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoJ1tFUlJPUl0gZmFpbCB0byBjcmVhdGUgYnVpbGQtYWN0aW9uJywgYWN0aW9uUHJvcHMuTmFtZSk7XG4gICAgICAgICAgICAgICAgICAgIHN1Y2Nlc3MgPSBmYWxzZTtcbiAgICAgICAgICAgICAgICB9XG4gICAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoJ1tFUlJPUl0gbm90IHN1cHBvcnRlZCBCdWlsZEtpbmQnLCBhY3Rpb25Qcm9wcy5LaW5kKTtcbiAgICAgICAgICAgICAgICBzdWNjZXNzID0gZmFsc2U7XG4gICAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgICAgLy8gfSBlbHNlIGlmIChhY3Rpb25UeXBlID09PSBBY3Rpb25UeXBlLkRlcGxveSkge1xuICAgICAgICAvLyAgICAgaWYgKGFjdGlvbktpbmQgPT0gQWN0aW9uS2luZC5EZXBsb3lTM0J1Y2tldCkge1xuICAgICAgICAvLyAgICAgICAgIGNvbnN0IHByb3BzID0gYWN0aW9uUHJvcHMuRGV0YWlsIGFzIERlcGxveUtpbmRTM0J1Y2tldFByb3BzO1xuICAgICAgICAvLyAgICAgICAgIGNvbnN0IHN0YWdlID0gdGhpcy5hZGRTdGFnZShhY3Rpb25Qcm9wcy5TdGFnZSk7XG4gICAgICAgIC8vICAgICAgICAgY29uc3QgYWN0aW9uID0gdGhpcy5jcmVhdGVBY3Rpb25EZXBsb3lTM0J1Y2tldChhY3Rpb25Qcm9wcy5OYW1lLCBwcm9wcywgYWN0aW9uUHJvcHMuT3JkZXIpO1xuXG4gICAgICAgIC8vICAgICAgICAgaWYgKGFjdGlvbikge1xuICAgICAgICAvLyAgICAgICAgICAgICBzdGFnZS5hZGRBY3Rpb24oYWN0aW9uKTtcbiAgICAgICAgLy8gICAgICAgICAgICAgdGhpcy5yZWdpc3RlckV2ZW50TGFtYmRhKGFjdGlvblByb3BzLCBhY3Rpb24pO1xuICAgICAgICAvLyAgICAgICAgIH0gZWxzZSB7XG4gICAgICAgIC8vICAgICAgICAgICAgIGNvbnNvbGUuZXJyb3IoJ1tFUlJPUl0gZmFpbCB0byBjcmVhdGUgZGVwbG95LWFjdGlvbicsIGFjdGlvblByb3BzLk5hbWUpO1xuICAgICAgICAvLyAgICAgICAgICAgICBzdWNjZXNzID0gZmFsc2U7XG4gICAgICAgIC8vICAgICAgICAgfVxuICAgICAgICAvLyAgICAgfSBlbHNlIHtcbiAgICAgICAgLy8gICAgICAgICBjb25zb2xlLmVycm9yKCdbRVJST1JdIG5vdCBzdXBwb3J0ZWQgRGVwbG95S2luZCcsIGFjdGlvblByb3BzLktpbmQpO1xuICAgICAgICAvLyAgICAgICAgIHN1Y2Nlc3MgPSBmYWxzZTtcbiAgICAgICAgLy8gICAgIH1cbiAgICAgICAgLy8gfVxuXG4gICAgICAgIHJldHVybiBzdWNjZXNzO1xuICAgIH1cblxuICAgIHByaXZhdGUgYWRkU3RhZ2Uoc3RhZ2VOYW1lOiBzdHJpbmcpOiBjb2RlcGlwZWxpbmUuSVN0YWdlIHtcbiAgICAgICAgbGV0IHN0YWdlID0gdW5kZWZpbmVkO1xuXG4gICAgICAgIGlmICh0aGlzLnN0YWdlTWFwLmhhcyhzdGFnZU5hbWUpKSB7XG4gICAgICAgICAgICBzdGFnZSA9IHRoaXMuc3RhZ2VNYXAuZ2V0KHN0YWdlTmFtZSk7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICBzdGFnZSA9IHRoaXMuY29kZVBpcGVsaW5lLmFkZFN0YWdlKHsgc3RhZ2VOYW1lOiBzdGFnZU5hbWUgfSk7XG4gICAgICAgICAgICB0aGlzLnN0YWdlTWFwLnNldChzdGFnZU5hbWUsIHN0YWdlKTtcbiAgICAgICAgfVxuXG4gICAgICAgIHJldHVybiBzdGFnZSE7XG4gICAgfVxuXG4gICAgcHJpdmF0ZSBjcmVhdGVBY3Rpb25Tb3VyY2VDb2RlQ29tbWl0KGFjdGlvbk5hbWU6IHN0cmluZywgcHJvcHM6IFNvdXJjZUtpbmRDb2RlQ29tbWl0UHJvcHMsIHJ1bk9yZGVyPzogbnVtYmVyKTogY29kZXBpcGVsaW5lLklBY3Rpb24ge1xuICAgICAgICBjb25zdCByZXBvID0gY29kZWNvbW1pdC5SZXBvc2l0b3J5LmZyb21SZXBvc2l0b3J5TmFtZShcbiAgICAgICAgICAgIHRoaXMsXG4gICAgICAgICAgICAnQ29kZUNvbW1pdC1SZXBvc2l0b3J5JyxcbiAgICAgICAgICAgIHByb3BzLlJlcG9zaXRvcnlOYW1lLFxuICAgICAgICApO1xuXG4gICAgICAgIHRoaXMuc291cmNlT3V0cHV0ID0gbmV3IGNvZGVwaXBlbGluZS5BcnRpZmFjdCgnU291cmNlT3V0cHV0JylcbiAgICAgICAgY29uc3QgYWN0aW9uID0gbmV3IGNvZGVwaXBlbGluZV9hY3Rpb25zLkNvZGVDb21taXRTb3VyY2VBY3Rpb24oe1xuICAgICAgICAgICAgYWN0aW9uTmFtZTogYWN0aW9uTmFtZSxcbiAgICAgICAgICAgIHJlcG9zaXRvcnk6IHJlcG8sXG4gICAgICAgICAgICBvdXRwdXQ6IHRoaXMuc291cmNlT3V0cHV0LFxuICAgICAgICAgICAgYnJhbmNoOiBwcm9wcy5CcmFuY2hOYW1lLFxuICAgICAgICAgICAgY29kZUJ1aWxkQ2xvbmVPdXRwdXQ6IHRydWUsXG4gICAgICAgICAgICBydW5PcmRlcjogcnVuT3JkZXJcbiAgICAgICAgfSk7XG5cbiAgICAgICAgcmV0dXJuIGFjdGlvbjtcbiAgICB9XG5cbiAgICBwcml2YXRlIGNyZWF0ZUFjdGlvblNvdXJjZVMzQnVja2V0KGFjdGlvbk5hbWU6IHN0cmluZywgcHJvcHM6IFNvdXJjZUtpbmRTM0J1Y2tldFByb3BzLCBydW5PcmRlcj86IG51bWJlcik6IGNvZGVwaXBlbGluZS5JQWN0aW9uIHtcbiAgICAgICAgY29uc3QgYnVja2V0ID0gczMuQnVja2V0LmZyb21CdWNrZXRBdHRyaWJ1dGVzKHRoaXMsIGAke2FjdGlvbk5hbWV9U291cmNlUzNCdWNrZXRgLCB7XG4gICAgICAgICAgICBidWNrZXROYW1lOiBwcm9wcy5CdWNrZXROYW1lLFxuICAgICAgICAgICAgYWNjb3VudDogcHJvcHMuQWNjb3VudCxcbiAgICAgICAgICAgIHJlZ2lvbjogcHJvcHMuUmVnaW9uXG4gICAgICAgIH0pO1xuXG4gICAgICAgIHRoaXMuc291cmNlT3V0cHV0ID0gbmV3IGNvZGVwaXBlbGluZS5BcnRpZmFjdCgnU291cmNlT3V0cHV0JylcbiAgICAgICAgY29uc3QgYWN0aW9uID0gbmV3IGNvZGVwaXBlbGluZV9hY3Rpb25zLlMzU291cmNlQWN0aW9uKHtcbiAgICAgICAgICAgIGFjdGlvbk5hbWU6IGFjdGlvbk5hbWUsXG4gICAgICAgICAgICBidWNrZXQsXG4gICAgICAgICAgICBidWNrZXRLZXk6IHByb3BzLkJ1Y2tldEtleSxcbiAgICAgICAgICAgIG91dHB1dDogdGhpcy5zb3VyY2VPdXRwdXQsXG4gICAgICAgICAgICBydW5PcmRlcjogcnVuT3JkZXJcbiAgICAgICAgfSk7XG5cbiAgICAgICAgcmV0dXJuIGFjdGlvbjtcbiAgICB9XG5cbiAgICBwcml2YXRlIGNyZWF0ZUFjdGlvbkFwcHJvdmVNYW51YWwoYWN0aW9uTmFtZTogc3RyaW5nLCBwcm9wczogQXBwcm92ZUtpbmRNYW51YWxQcm9wcywgcnVuT3JkZXI/OiBudW1iZXIpOiBjb2RlcGlwZWxpbmUuSUFjdGlvbiB7XG4gICAgICAgIHJldHVybiBuZXcgY29kZXBpcGVsaW5lX2FjdGlvbnMuTWFudWFsQXBwcm92YWxBY3Rpb24oe1xuICAgICAgICAgICAgYWN0aW9uTmFtZTogYWN0aW9uTmFtZSxcbiAgICAgICAgICAgIGFkZGl0aW9uYWxJbmZvcm1hdGlvbjogcHJvcHMuRGVzY3JpcHRpb24sXG4gICAgICAgICAgICBydW5PcmRlcjogcnVuT3JkZXIsXG4gICAgICAgIH0pXG4gICAgfVxuXG4gICAgcHJpdmF0ZSBjcmVhdGVBY3Rpb25CdWlsZENvZGVCdWlsZChhY3Rpb25Qcm9wczogQWN0aW9uUHJvcHMsIGJ1aWxkUHJvcHM6IEJ1aWxkS2luZENvZGVCdWlsZFByb3BzLCBidWlsZFBvbGljaWVzPzogaWFtLlBvbGljeVN0YXRlbWVudFtdKTogY29kZXBpcGVsaW5lLklBY3Rpb24gfCB1bmRlZmluZWQge1xuICAgICAgICBsZXQgYXBwQ29uZmlnOiBBcHBDb25maWcgPSBKU09OLnBhcnNlKGZzLnJlYWRGaWxlU3luYyhidWlsZFByb3BzLkFwcENvbmZpZ0ZpbGUpLnRvU3RyaW5nKCkpO1xuXG4gICAgICAgIGxldCBidWlsZFNwZWMgPSB1bmRlZmluZWQ7XG4gICAgICAgIGNvbnN0IGFzc3VtZVJvbGVFbmFibGUgPSBidWlsZFByb3BzLkJ1aWxkQXNzdW1lUm9sZUFybiA/IHRydWUgOiBmYWxzZTtcbiAgICAgICAgaWYgKGJ1aWxkUHJvcHMuQnVpbGRDb21tYW5kcyAmJiBidWlsZFByb3BzLkJ1aWxkQ29tbWFuZHMubGVuZ3RoID4gMCkge1xuICAgICAgICAgICAgYnVpbGRTcGVjID0gdGhpcy5jcmVhdGVCdWlsZFNwZWNVc2luZ0NvbW1hbmRzKGJ1aWxkUHJvcHMuQnVpbGRDb21tYW5kcywgYXNzdW1lUm9sZUVuYWJsZSk7XG4gICAgICAgIH0gZWxzZSBpZiAoYnVpbGRQcm9wcy5CdWlsZERlcGxveVN0YWNrcyAmJiBidWlsZFByb3BzLkJ1aWxkRGVwbG95U3RhY2tzLlN0YWNrTmFtZUxpc3QubGVuZ3RoID4gMCkge1xuICAgICAgICAgICAgYnVpbGRTcGVjID0gdGhpcy5jcmVhdGVCdWlsZFNwZWNVc2luZ1N0YWNrTmFtZShidWlsZFByb3BzLkJ1aWxkRGVwbG95U3RhY2tzLCBhc3N1bWVSb2xlRW5hYmxlKTtcbiAgICAgICAgfSBlbHNlIGlmIChidWlsZFByb3BzLkJ1aWxkU3BlY0ZpbGUgJiYgYnVpbGRQcm9wcy5CdWlsZFNwZWNGaWxlLmxlbmd0aCA+IDMpIHtcbiAgICAgICAgICAgIGJ1aWxkU3BlYyA9IGNvZGVidWlsZC5CdWlsZFNwZWMuZnJvbVNvdXJjZUZpbGVuYW1lKGJ1aWxkUHJvcHMuQnVpbGRTcGVjRmlsZSk7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICBjb25zb2xlLmVycm9yKCdbRVJST1JdIG5vdCBzdXBwb3J0ZWQgQ29kZUJ1aWxkIC0gQnVpbGRTcGVjVHlwZScpO1xuICAgICAgICB9XG5cbiAgICAgICAgbGV0IGJ1aWxkQWN0aW9uID0gdW5kZWZpbmVkO1xuICAgICAgICBpZiAoYnVpbGRTcGVjKSB7XG4gICAgICAgICAgICBsZXQgcHJvamVjdDogY29kZWJ1aWxkLklQcm9qZWN0ID0gbmV3IGNvZGVidWlsZC5QaXBlbGluZVByb2plY3QodGhpcywgYCR7YWN0aW9uUHJvcHMuU3RhZ2V9LSR7YWN0aW9uUHJvcHMuTmFtZX0tUHJvamVjdGAsIHtcbiAgICAgICAgICAgICAgICBlbnZpcm9ubWVudDoge1xuICAgICAgICAgICAgICAgICAgICBidWlsZEltYWdlOiBjb2RlYnVpbGQuTGludXhCdWlsZEltYWdlLlNUQU5EQVJEXzVfMCxcbiAgICAgICAgICAgICAgICAgICAgY29tcHV0ZVR5cGU6IGNvZGVidWlsZC5Db21wdXRlVHlwZS5NRURJVU0sXG4gICAgICAgICAgICAgICAgICAgIHByaXZpbGVnZWQ6IHRydWUsXG4gICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgICAgICBlbnZpcm9ubWVudFZhcmlhYmxlczoge1xuICAgICAgICAgICAgICAgICAgICBBQ0NPVU5UOiB7IHZhbHVlOiBgJHthcHBDb25maWcuUHJvamVjdC5BY2NvdW50fWAgfSxcbiAgICAgICAgICAgICAgICAgICAgUkVHSU9OOiB7IHZhbHVlOiBgJHthcHBDb25maWcuUHJvamVjdC5SZWdpb259YCB9LFxuICAgICAgICAgICAgICAgICAgICBQUk9KRUNUX05BTUU6IHsgdmFsdWU6IGAke2FwcENvbmZpZy5Qcm9qZWN0Lk5hbWV9YCB9LFxuICAgICAgICAgICAgICAgICAgICBQUk9KRUNUX1NUQUdFOiB7IHZhbHVlOiBgJHthcHBDb25maWcuUHJvamVjdC5TdGFnZX1gIH0sXG4gICAgICAgICAgICAgICAgICAgIFBST0pFQ1RfUFJFRklYOiB7IHZhbHVlOiBgJHt0aGlzLnByb2plY3RQcmVmaXh9YCB9LFxuICAgICAgICAgICAgICAgICAgICBBUFBfQ09ORklHOiB7IHZhbHVlOiBidWlsZFByb3BzLkFwcENvbmZpZ0ZpbGUgfSxcbiAgICAgICAgICAgICAgICAgICAgQVNTVU1FX1JPTEVfQVJOOiB7IHZhbHVlOiBidWlsZFByb3BzLkJ1aWxkQXNzdW1lUm9sZUFybiA/IGJ1aWxkUHJvcHMuQnVpbGRBc3N1bWVSb2xlQXJuIDogJycgfSxcbiAgICAgICAgICAgICAgICAgICAgT05fUElQRUxJTkU6IHsgdmFsdWU6ICdZRVMnIH1cbiAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgIGJ1aWxkU3BlYzogYnVpbGRTcGVjLFxuICAgICAgICAgICAgICAgIHRpbWVvdXQ6IGNkay5EdXJhdGlvbi5taW51dGVzKDYwKVxuICAgICAgICAgICAgfSk7XG5cbiAgICAgICAgICAgIHByb2plY3QuYWRkVG9Sb2xlUG9saWN5KHRoaXMuZ2V0RGVwbG95Q29tbW9uUG9saWN5KCkpO1xuICAgICAgICAgICAgaWYgKGJ1aWxkUG9saWNpZXMpIHtcbiAgICAgICAgICAgICAgICBidWlsZFBvbGljaWVzLmZvckVhY2gocG9saWN5ID0+IHByb2plY3QuYWRkVG9Sb2xlUG9saWN5KHBvbGljeSkpO1xuICAgICAgICAgICAgfSBlbHNlIHtcbiAgICAgICAgICAgICAgICBwcm9qZWN0LnJvbGU/LmFkZE1hbmFnZWRQb2xpY3koaWFtLk1hbmFnZWRQb2xpY3kuZnJvbUF3c01hbmFnZWRQb2xpY3lOYW1lKCdBZG1pbmlzdHJhdG9yQWNjZXNzJykpO1xuICAgICAgICAgICAgfVxuXG4gICAgICAgICAgICAvLyB0aGlzLmJ1aWxkT3V0cHV0ID0gbmV3IGNvZGVwaXBlbGluZS5BcnRpZmFjdChgJHthY3Rpb25Qcm9wcy5OYW1lfUJ1aWxkT3V0cHV0YCk7XG5cbiAgICAgICAgICAgIGJ1aWxkQWN0aW9uID0gbmV3IGNvZGVwaXBlbGluZV9hY3Rpb25zLkNvZGVCdWlsZEFjdGlvbih7XG4gICAgICAgICAgICAgICAgYWN0aW9uTmFtZTogYWN0aW9uUHJvcHMuTmFtZSxcbiAgICAgICAgICAgICAgICBwcm9qZWN0LFxuICAgICAgICAgICAgICAgIGlucHV0OiB0aGlzLnNvdXJjZU91dHB1dCxcbiAgICAgICAgICAgICAgICAvLyBvdXRwdXRzOiBbdGhpcy5idWlsZE91dHB1dF0sXG4gICAgICAgICAgICAgICAgcnVuT3JkZXI6IGFjdGlvblByb3BzLk9yZGVyXG4gICAgICAgICAgICB9KTtcbiAgICAgICAgfVxuXG4gICAgICAgIHJldHVybiBidWlsZEFjdGlvbjtcbiAgICB9XG5cbiAgICBwcml2YXRlIGNyZWF0ZUJ1aWxkU3BlY1VzaW5nQ29tbWFuZHMoYnVpbGRDb21tYW5kczogc3RyaW5nW10sIGFzc3VtZVJvbGVFbmFibGU6IGJvb2xlYW4pOiBjb2RlYnVpbGQuQnVpbGRTcGVjIHtcbiAgICAgICAgY29uc3QgYnVpbGRTcGVjID0gY29kZWJ1aWxkLkJ1aWxkU3BlYy5mcm9tT2JqZWN0KFxuICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgIHZlcnNpb246IFwiMC4yXCIsXG4gICAgICAgICAgICAgICAgcGhhc2VzOiB7XG4gICAgICAgICAgICAgICAgICAgIGluc3RhbGw6IHtcbiAgICAgICAgICAgICAgICAgICAgICAgIC8vIGh0dHBzOi8vZG9jcy5hd3MuYW1hem9uLmNvbS9jb2RlYnVpbGQvbGF0ZXN0L3VzZXJndWlkZS9ydW50aW1lLXZlcnNpb25zLmh0bWxcbiAgICAgICAgICAgICAgICAgICAgICAgICdydW50aW1lLXZlcnNpb25zJzoge1xuICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5vZGVqczogMTRcbiAgICAgICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tYW5kczogdGhpcy5jcmVhdGVJbnN0YWxsQ29tbWFuZHMoYXNzdW1lUm9sZUVuYWJsZSwgZmFsc2UpXG4gICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgICAgIHByZV9idWlsZDoge1xuICAgICAgICAgICAgICAgICAgICAgICAgY29tbWFuZHM6IFtcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAncHdkJyxcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAnbHMgLWwnXG4gICAgICAgICAgICAgICAgICAgICAgICBdXG4gICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgICAgIGJ1aWxkOiB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tYW5kczogYnVpbGRDb21tYW5kc1xuICAgICAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgICAgICBwb3N0X2J1aWxkOiB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tYW5kczogW1xuICAgICAgICAgICAgICAgICAgICAgICAgICAgICdwd2QnLFxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICdscyAtbCdcbiAgICAgICAgICAgICAgICAgICAgICAgIF1cbiAgICAgICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgYXJ0aWZhY3RzOiB7XG4gICAgICAgICAgICAgICAgICAgIGZpbGVzOiBbXG4gICAgICAgICAgICAgICAgICAgICAgICAnKiovKidcbiAgICAgICAgICAgICAgICAgICAgXSxcbiAgICAgICAgICAgICAgICAgICAgJ2V4Y2x1ZGUtcGF0aHMnOiBbXG4gICAgICAgICAgICAgICAgICAgICAgICAnY2RrLm91dC8nLFxuICAgICAgICAgICAgICAgICAgICAgICAgJ25vZGVfbW9kdWxlcy8nLFxuICAgICAgICAgICAgICAgICAgICAgICAgJy5naXQvJ1xuICAgICAgICAgICAgICAgICAgICBdXG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgfVxuICAgICAgICApO1xuICAgICAgICByZXR1cm4gYnVpbGRTcGVjO1xuICAgIH1cblxuICAgIC8vIGh0dHBzOi8vZG9jcy5hd3MuYW1hem9uLmNvbS9jb2RlYnVpbGQvbGF0ZXN0L3VzZXJndWlkZS9idWlsZC1zcGVjLXJlZi5odG1sXG4gICAgcHJpdmF0ZSBjcmVhdGVCdWlsZFNwZWNVc2luZ1N0YWNrTmFtZShwcm9wczogQnVpbGREZXBsb3lTdGFja3NQcm9wcywgYXNzdW1lUm9sZUVuYWJsZTogYm9vbGVhbik6IGNvZGVidWlsZC5CdWlsZFNwZWMge1xuICAgICAgICBjb25zdCBjZGtEZXBsb3lTdGFja3NDb21tYW5kcyA9IHByb3BzLlN0YWNrTmFtZUxpc3QubWFwKHN0YWNrTmFtZSA9PiB7XG4gICAgICAgICAgICBjb25zdCBhcmdzID0gc3RhY2tOYW1lLnRyaW0oKS5zcGxpdCgnICcpO1xuICAgICAgICAgICAgY29uc3QgcHVyZVN0YWNrTmFtZSA9IGFyZ3NbMF07XG4gICAgICAgICAgICBhcmdzWzBdID0gYGNkayBkZXBsb3kgKiR7cHVyZVN0YWNrTmFtZX0qIC0tcmVxdWlyZS1hcHByb3ZhbCBuZXZlcmA7XG4gICAgICAgICAgICByZXR1cm4gYXJncy5qb2luKCcgJyk7XG4gICAgICAgIH0pO1xuICAgICAgICBcbiAgICAgICAgY29uc3QgYnVpbGRTcGVjID0gY29kZWJ1aWxkLkJ1aWxkU3BlYy5mcm9tT2JqZWN0KFxuICAgICAgICAgICAge1xuICAgICAgICAgICAgICAgIHZlcnNpb246IFwiMC4yXCIsXG4gICAgICAgICAgICAgICAgcGhhc2VzOiB7XG4gICAgICAgICAgICAgICAgICAgIGluc3RhbGw6IHtcbiAgICAgICAgICAgICAgICAgICAgICAgICdydW50aW1lLXZlcnNpb25zJzoge1xuICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5vZGVqczogMTRcbiAgICAgICAgICAgICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tYW5kczogdGhpcy5jcmVhdGVJbnN0YWxsQ29tbWFuZHMoYXNzdW1lUm9sZUVuYWJsZSwgdHJ1ZSlcbiAgICAgICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgICAgICAgICAgcHJlX2J1aWxkOiB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tYW5kczogcHJvcHMuUHJlQ29tbWFuZHNcbiAgICAgICAgICAgICAgICAgICAgfSxcbiAgICAgICAgICAgICAgICAgICAgYnVpbGQ6IHtcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbW1hbmRzOiBjZGtEZXBsb3lTdGFja3NDb21tYW5kc1xuICAgICAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgICAgICBwb3N0X2J1aWxkOiB7XG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tYW5kczogcHJvcHMuUG9zdENvbW1hbmRzXG4gICAgICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgICAgIGFydGlmYWN0czoge1xuICAgICAgICAgICAgICAgICAgICBmaWxlczogW1xuICAgICAgICAgICAgICAgICAgICAgICAgJyoqLyonXG4gICAgICAgICAgICAgICAgICAgIF0sXG4gICAgICAgICAgICAgICAgICAgICdleGNsdWRlLXBhdGhzJzogW1xuICAgICAgICAgICAgICAgICAgICAgICAgJ2Nkay5vdXQvJyxcbiAgICAgICAgICAgICAgICAgICAgICAgICdub2RlX21vZHVsZXMvJyxcbiAgICAgICAgICAgICAgICAgICAgICAgICcuZ2l0LydcbiAgICAgICAgICAgICAgICAgICAgXVxuICAgICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH0pO1xuICAgICAgICByZXR1cm4gYnVpbGRTcGVjO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlQWN0aW9uRGVwbG95UzNCdWNrZXQoYWN0aW9uTmFtZTogc3RyaW5nLCBwcm9wczogRGVwbG95S2luZFMzQnVja2V0UHJvcHMsIHJ1bk9yZGVyPzogbnVtYmVyKTogY29kZXBpcGVsaW5lLklBY3Rpb24ge1xuICAgICAgICBjb25zdCBidWNrZXQgPSBzMy5CdWNrZXQuZnJvbUJ1Y2tldEF0dHJpYnV0ZXModGhpcywgYCR7YWN0aW9uTmFtZX1EZXBsb3lTM0J1Y2tldGAsIHtcbiAgICAgICAgICAgIGJ1Y2tldE5hbWU6IHByb3BzLkJ1Y2tldE5hbWUsXG4gICAgICAgICAgICBhY2NvdW50OiBwcm9wcy5BY2NvdW50LFxuICAgICAgICAgICAgcmVnaW9uOiBwcm9wcy5SZWdpb25cbiAgICAgICAgfSk7XG5cbiAgICAgICAgY29uc3QgYWN0aW9uID0gbmV3IGNvZGVwaXBlbGluZV9hY3Rpb25zLlMzRGVwbG95QWN0aW9uKHtcbiAgICAgICAgICAgIGFjdGlvbk5hbWU6IGFjdGlvbk5hbWUsXG4gICAgICAgICAgICBpbnB1dDogdGhpcy5idWlsZE91dHB1dCxcbiAgICAgICAgICAgIGJ1Y2tldFxuICAgICAgICB9KTtcblxuICAgICAgICByZXR1cm4gYWN0aW9uO1xuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlSW5zdGFsbENvbW1hbmRzKGFzc3VtZVJvbGVFbmFibGU6IGJvb2xlYW4sIHNldHVwRW5hYmxlOiBib29sZWFuKTogc3RyaW5nW10ge1xuICAgICAgICBsZXQgY29tbWFuZHM6IHN0cmluZ1tdID0gW107XG5cbiAgICAgICAgY29uc3QgYXNzdW1lUm9sZUNvbW1hbmRzID0gW1xuICAgICAgICAgICAgJ2NyZWRzPSQobWt0ZW1wIC1kKS9jcmVkcy5qc29uJyxcbiAgICAgICAgICAgICdhd3Mgc3RzIGFzc3VtZS1yb2xlIC0tcm9sZS1hcm4gJEFTU1VNRV9ST0xFX0FSTiAtLXJvbGUtc2Vzc2lvbi1uYW1lIGFzc3VtZV9yb2xlID4gJGNyZWRzJyxcbiAgICAgICAgICAgIGBleHBvcnQgQVdTX0FDQ0VTU19LRVlfSUQ9JChjYXQgJGNyZWRzIHwgZ3JlcCBcIkFjY2Vzc0tleUlkXCIgfCBjdXQgLWQgJ1wiJyAtZiA0KWAsXG4gICAgICAgICAgICBgZXhwb3J0IEFXU19TRUNSRVRfQUNDRVNTX0tFWT0kKGNhdCAkY3JlZHMgfCBncmVwIFwiU2VjcmV0QWNjZXNzS2V5XCIgfCBjdXQgLWQgJ1wiJyAtZiA0KWAsXG4gICAgICAgICAgICBgZXhwb3J0IEFXU19TRVNTSU9OX1RPS0VOPSQoY2F0ICRjcmVkcyB8IGdyZXAgXCJTZXNzaW9uVG9rZW5cIiB8IGN1dCAtZCAnXCInIC1mIDQpYCxcbiAgICAgICAgXVxuXG4gICAgICAgIGNvbnN0IHNldHVwSW5zdGFsbENvbW1hbmRzID0gW1xuICAgICAgICAgICAgYG5wbSBpbnN0YWxsIC1nIGF3cy1jZGske0NES19WRVJ9YCxcbiAgICAgICAgICAgICducG0gaW5zdGFsbCdcbiAgICAgICAgXVxuXG4gICAgICAgIGlmIChhc3N1bWVSb2xlRW5hYmxlKSB7XG4gICAgICAgICAgICBjb21tYW5kcyA9IGNvbW1hbmRzLmNvbmNhdChhc3N1bWVSb2xlQ29tbWFuZHMpO1xuICAgICAgICB9XG4gICAgICAgIGlmIChzZXR1cEVuYWJsZSkge1xuICAgICAgICAgICAgY29tbWFuZHMgPSBjb21tYW5kcy5jb25jYXQoc2V0dXBJbnN0YWxsQ29tbWFuZHMpO1xuICAgICAgICB9XG5cbiAgICAgICAgcmV0dXJuIGNvbW1hbmRzO1xuICAgIH1cblxuICAgIHByaXZhdGUgZ2V0RGVwbG95Q29tbW9uUG9saWN5KCk6IGlhbS5Qb2xpY3lTdGF0ZW1lbnQge1xuICAgICAgICBjb25zdCBzdGF0ZW1lbnQgPSBuZXcgaWFtLlBvbGljeVN0YXRlbWVudCgpO1xuICAgICAgICBzdGF0ZW1lbnQuYWRkQWN0aW9ucyhcbiAgICAgICAgICAgIFwiY2xvdWRmb3JtYXRpb246KlwiLFxuICAgICAgICAgICAgXCJsYW1iZGE6KlwiLFxuICAgICAgICAgICAgXCJzMzoqXCIsXG4gICAgICAgICAgICBcInNzbToqXCIsXG4gICAgICAgICAgICBcImlhbTpQYXNzUm9sZVwiLFxuICAgICAgICAgICAgXCJrbXM6KlwiLFxuICAgICAgICAgICAgXCJldmVudHM6KlwiLFxuICAgICAgICAgICAgXCJzdHM6QXNzdW1lUm9sZVwiXG4gICAgICAgICk7XG4gICAgICAgIHN0YXRlbWVudC5hZGRSZXNvdXJjZXMoXCIqXCIpO1xuICAgICAgICByZXR1cm4gc3RhdGVtZW50O1xuICAgIH1cblxuICAgIHByaXZhdGUgcmVnaXN0ZXJFdmVudExhbWJkYShhY3Rpb25Qcm9wczogQWN0aW9uUHJvcHMsIGFjdGlvbjogY29kZXBpcGVsaW5lLklBY3Rpb24pIHtcbiAgICAgICAgaWYgKGFjdGlvblByb3BzLkV2ZW50U3RhdGVMYW1iZGFcbiAgICAgICAgICAgICYmIGFjdGlvblByb3BzLkV2ZW50U3RhdGVMYW1iZGEuQ29kZVBhdGggJiYgYWN0aW9uUHJvcHMuRXZlbnRTdGF0ZUxhbWJkYS5Db2RlUGF0aC5sZW5ndGggPiAwXG4gICAgICAgICAgICAmJiBhY3Rpb25Qcm9wcy5FdmVudFN0YXRlTGFtYmRhLkhhbmRsZXIgJiYgYWN0aW9uUHJvcHMuRXZlbnRTdGF0ZUxhbWJkYS5IYW5kbGVyLmxlbmd0aCA+IDApIHtcblxuICAgICAgICAgICAgYWN0aW9uPy5vblN0YXRlQ2hhbmdlKFxuICAgICAgICAgICAgICAgIGAke2FjdGlvblByb3BzLlN0YWdlfS0ke2FjdGlvblByb3BzLk5hbWV9LUV2ZW50U3RhdGVgLFxuICAgICAgICAgICAgICAgIG5ldyB0YXJnZXRzLkxhbWJkYUZ1bmN0aW9uKHRoaXMuY3JlYXRlRXZlbnRTdGF0ZUxhbWJkYShgJHthY3Rpb25Qcm9wcy5TdGFnZX0tJHthY3Rpb25Qcm9wcy5OYW1lfS1FdmVudFN0YXRlTGFtYmRhYCxcbiAgICAgICAgICAgICAgICAgICAgYWN0aW9uUHJvcHMuRXZlbnRTdGF0ZUxhbWJkYSkpKTtcbiAgICAgICAgfVxuICAgIH1cblxuICAgIHByaXZhdGUgY3JlYXRlRXZlbnRTdGF0ZUxhbWJkYShiYXNlTmFtZTogc3RyaW5nLCBwcm9wczogRXZlbnRTdGF0ZUxhbWJkYVByb3BzKTogbGFtYmRhLkZ1bmN0aW9uIHtcbiAgICAgICAgY29uc3QgZnVuYyA9IG5ldyBsYW1iZGEuRnVuY3Rpb24odGhpcywgYmFzZU5hbWUsIHtcbiAgICAgICAgICAgIGZ1bmN0aW9uTmFtZTogYCR7dGhpcy5wcm9qZWN0UHJlZml4fS0ke2Jhc2VOYW1lfWAsXG4gICAgICAgICAgICBydW50aW1lOiBuZXcgbGFtYmRhLlJ1bnRpbWUocHJvcHMuUnVudGltZSksXG4gICAgICAgICAgICBjb2RlOiBsYW1iZGEuQ29kZS5mcm9tQXNzZXQocHJvcHMuQ29kZVBhdGgpLFxuICAgICAgICAgICAgaGFuZGxlcjogcHJvcHMuSGFuZGxlclxuICAgICAgICB9KVxuXG4gICAgICAgIHJldHVybiBmdW5jO1xuICAgIH1cbn1cbiJdfQ==