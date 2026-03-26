#!/bin/sh

# Usage: sh script/destroy_stacks.sh config/app-config-dev.json
export APP_CONFIG=$1

PROFILE_NAME=$(cat "$APP_CONFIG" | jq -r '.Project.Profile')

echo "==--------ConfigInfo---------=="
echo "$APP_CONFIG"
echo "$PROFILE_NAME"
if [ -z "$PROFILE_NAME" ]; then
    echo "Using default AWS profile"
else
    echo "Using AWS profile: $PROFILE_NAME"
    export AWS_PROFILE=$PROFILE_NAME
fi
echo .
echo .


echo "==--------CDKVersionCheck---------=="
alias cdk-local="./node_modules/.bin/cdk"
cdk --version
cdk-local --version
echo .
echo .


echo "==--------DestroyStacksStepByStep---------=="
cdk-local destroy *-ReviewDashboardStack --force
cdk-local destroy *-ReviewAnalysisStack --force
cdk-local destroy *-ApiGatewayStack --force
cdk-local destroy *-ReviewBackendStack --force

echo .
echo .
