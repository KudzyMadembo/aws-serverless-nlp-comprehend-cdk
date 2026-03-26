#!/bin/sh

# Usage: sh script/setup_initials.sh config/app-config-dev.json
export APP_CONFIG=$1

echo "==--------CheckDependencies---------=="
aws --version
npm --version
cdk --version
jq --version
pip3 --version

ACCOUNT=$(cat "$APP_CONFIG" | jq -r '.Project.Account')
REGION=$(cat "$APP_CONFIG" | jq -r '.Project.Region')
PROFILE_NAME=$(cat "$APP_CONFIG" | jq -r '.Project.Profile')


echo "==--------ConfigInfo---------=="
echo "$APP_CONFIG"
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


echo "==--------InstallDependencies---------=="
npm install
echo .
echo .


echo "==--------CDKVersionCheck---------=="
alias cdk-local="./node_modules/.bin/cdk"
cdk --version
cdk-local --version
echo .
echo .


echo "==--------BootstrapCDKEnvironment---------=="
cdk-local bootstrap aws://$ACCOUNT/$REGION
echo .
echo .

