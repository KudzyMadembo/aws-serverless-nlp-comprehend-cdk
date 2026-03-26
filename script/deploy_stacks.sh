#!/bin/sh

# Usage: sh script/deploy_stacks.sh config/app-config-dev.json
export APP_CONFIG=$1

ACCOUNT=$(cat "$APP_CONFIG" | jq -r '.Project.Account')
REGION=$(cat "$APP_CONFIG" | jq -r '.Project.Region')
PROJECT_NAME=$(cat "$APP_CONFIG" | jq -r '.Project.Name')
PROJECT_STAGE=$(cat "$APP_CONFIG" | jq -r '.Project.Stage')
PROFILE_NAME=$(cat "$APP_CONFIG" | jq -r '.Project.Profile')
PROJECT_PREFIX=$PROJECT_NAME$PROJECT_STAGE

echo "==--------ConfigInfo---------=="
echo "$APP_CONFIG"
echo "$PROJECT_PREFIX"
echo "$REGION"
echo "$PROFILE_NAME"
if [ -z "$PROFILE_NAME" ]; then
    echo "Project.Profile is empty, using default AWS profile"
else
    if [ -z "$ON_PIPELINE" ]; then
        echo "Using AWS profile: $PROFILE_NAME"
        export AWS_PROFILE=$PROFILE_NAME
    else
        echo "CodePipeline detected, using default AWS profile"
    fi
fi
echo .
echo .

echo "==--------CDKVersionCheck---------=="
alias cdk-local="./node_modules/.bin/cdk"
cdk --version
cdk-local --version
echo .
echo .

echo "==--------ListStacks---------=="
cdk-local list
echo .
echo .

echo "==--------DeployStacksStepByStep---------=="
cdk-local deploy *-ReviewBackendStack --require-approval never
cdk-local deploy *-ApiGatewayStack --require-approval never --outputs-file script/output/ApiGatewayStack.json
cdk-local deploy *-ReviewAnalysisStack --require-approval never --outputs-file script/output/ReviewAnalysisStack.json
cdk-local deploy *-ReviewDashboardStack --require-approval never

echo .
echo .
echo .
echo "completed"
