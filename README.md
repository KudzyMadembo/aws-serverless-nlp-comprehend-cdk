# AWS Serverless NLP with Amazon Comprehend (CDK)

This sample demonstrates how to build a serverless review analytics platform on AWS using:

* Amazon Comprehend for NLP
* AWS serverless services for ingestion, processing, and analytics
* AWS CDK (TypeScript) for infrastructure as code

The implementation focuses on near real-time review processing and dashboard-based observability.

## Overview

When a review arrives through the API:

1. It is persisted in DynamoDB.
2. Sentiment is calculated immediately.
3. DynamoDB Streams triggers a second Lambda for batch entity/syntax extraction.
4. Enriched events are pushed to Kinesis, delivered to S3 via Firehose, and queried with Athena/Glue.
5. CloudWatch dashboards and alarms provide runtime visibility.

## Services Used

### Amazon Comprehend

* [DetectSentiment](https://boto3.amazonaws.com/v1/documentation/api/latest/reference/services/comprehend.html#Comprehend.Client.detect_sentiment)
* [BatchDetectEntities](https://boto3.amazonaws.com/v1/documentation/api/latest/reference/services/comprehend.html#Comprehend.Client.batch_detect_entities)
* [BatchDetectSyntax](https://boto3.amazonaws.com/v1/documentation/api/latest/reference/services/comprehend.html#Comprehend.Client.batch_detect_syntax)

### AWS Serverless and Analytics

* [AWS Lambda](https://aws.amazon.com/lambda)
* [Amazon API Gateway](https://aws.amazon.com/api-gateway)
* [Amazon DynamoDB](https://aws.amazon.com/dynamodb)
* [Amazon Kinesis Data Streams](https://aws.amazon.com/kinesis)
* [Amazon Kinesis Data Firehose](https://aws.amazon.com/kinesis/data-firehose)
* [Amazon S3](https://aws.amazon.com/s3)
* [AWS Glue](https://aws.amazon.com/glue)
* [Amazon Athena](https://aws.amazon.com/athena)
* [Amazon QuickSight](https://aws.amazon.com/quicksight)
* [Amazon CloudWatch](https://aws.amazon.com/cloudwatch)

### CDK Ecosystem

* [AWS CDK](https://aws.amazon.com/cdk)
* [AWS Solutions Constructs](https://docs.aws.amazon.com/solutions/latest/constructs/welcome.html)
* [AWS CDK Project Customization Template](https://github.com/aws-samples/aws-cdk-project-template-for-devops)

## Architecture

Implemented capabilities:

* Serverless review API
* Real-time sentiment extraction
* Stream/batch entity and syntax extraction
* Near real-time analytics pipeline
* Monitoring and alerting dashboard

![solution_architecture](docs/asset/solution_architecture.png)

## Project Layout

* `config`: stage-specific CDK config JSON files
* `infra`: CDK app and stack definitions
* `infra/app-main.ts`: CDK app entrypoint
* `infra/stack`: stack implementations
* `codes/lambda`: Python Lambda source code
* `script`: setup/deploy/destroy/simulation scripts
* `script/simulation`: data simulation helpers
* `test`: CDK/security checks and tests

## Prerequisites

Install and configure:

* AWS account and IAM user
* AWS CLI (`aws configure --profile <name>`)
* Node.js (`node --version`)
* AWS CDK CLI (`cdk --version`)
* `jq` (`jq --version`)
* `curl` (`curl --version`)
* Python 3 (`python3 --version`)

## Run with Docker (and share as a file)

Build the image:

```bash
docker build -t serverless-nlp-cdk:latest .
```

Run a shell inside the container with your local AWS credentials mounted:

```bash
docker run --rm -it \
  -v ~/.aws:/root/.aws \
  -v "$(pwd)":/workspace \
  serverless-nlp-cdk:latest
```

PowerShell equivalent:

```powershell
docker run --rm -it `
  -v "$HOME/.aws:/root/.aws" `
  -v "${PWD}:/workspace" `
  serverless-nlp-cdk:latest
```

Inside the container, run normal project commands (examples):

```bash
npm test
npm run build
cdk list
```

Create a single file you can share with friends:

```bash
docker save -o serverless-nlp-cdk.tar serverless-nlp-cdk:latest
```

Your friends can load and run it with:

```bash
docker load -i serverless-nlp-cdk.tar
docker run --rm -it serverless-nlp-cdk:latest
```

## Configuration

For a **development** environment, copy the template and then edit the copy (the real `app-config-dev.json` is intentionally not committed so account IDs and alert emails stay private):

```bash
cp config/app-config-dev.example.json config/app-config-dev.json
```

PowerShell:

```powershell
Copy-Item config/app-config-dev.example.json config/app-config-dev.json
```

Edit `config/app-config-dev.json` (or another file under `config/`) and update:

* `Project.Account`
* `Project.Region`
* `Project.Profile` (optional if using default profile)
* `Stack.ReviewDashboard.SubscriptionEmails`

`Project.Name` and `Project.Stage` can usually remain as-is unless you want a custom prefix.

## Setup

> Caution: this solution includes services that may incur costs beyond the AWS Free Tier.

```bash
sh script/setup_initials.sh config/app-config-dev.json
```

## Deploy

Deploy all stacks in the required first-time order:

```bash
sh script/deploy_stacks.sh config/app-config-dev.json
```

Or manually:

```bash
export AWS_PROFILE=[your profile]
export APP_CONFIG=config/app-config-dev.json

cdk list
cdk deploy *-ReviewBackendStack
cdk deploy *-ApiGatewayStack --outputs-file script/output/ApiGatewayStack.json
cdk deploy *-ReviewAnalysisStack --outputs-file script/output/ReviewAnalysisStack.json
cdk deploy *-ReviewDashboardStack
```

For the first deployment, preserve this order because later stacks depend on outputs from earlier ones.

![deploy-cloudformation](docs/asset/deploy-cloudformation.png)

## Simulation

### 1) Create and confirm a Cognito user

```bash
sh script/simulation/create_user.sh [aws profile] [new user id] [new user password] [cognito user pool id]
```

`[cognito user pool id]` can be found in `script/output/ApiGatewayStack.json` (`OutputUserPoolId`).

Password policy in `infra/stack/api-gateway-stack.ts` requires:

* symbols
* uppercase letters
* digits
* minimum length of 8

![cognito-user-creation](docs/asset/cognito-user-creation.png)

### 2) Send review traffic

```bash
python3 script/simulation/request_reviews.py --profile [aws profile] --url [api url + /review] --pool [user pool client id] --id [user id] --pw [user password]
```

Values:

* API URL: `OutputRestApiUrl` from `script/output/ApiGatewayStack.json`
* Pool client ID: `OutputUserPoolClientId` from `script/output/ApiGatewayStack.json`

## Monitoring and Analytics

### CloudWatch Dashboard

After simulation runs for a while, check the dashboard widgets:

* API Gateway
* Lambda
* DynamoDB
* Kinesis / Firehose

![dashboard-apigateway](docs/asset/dashboard-apigateway.png)
![dashboard-kinesis](docs/asset/dashboard-kinesis.png)

### Athena Saved Queries

`ReviewAnalysisStack` creates the Athena workgroup and named queries.
Open Athena Query Editor, switch to the deployed workgroup, and run saved queries in order.

![qthena-queries](docs/asset/qthena-queries.png)
![athena-tables](docs/asset/athena-tables.png)

### QuickSight

CDK provisions the QuickSight access role, but dataset/analysis/dashboard creation is still manual.

Use the role from `script/output/ReviewAnalysisStack.json` (`OutputQuickSightRole`) in QuickSight security settings.

![quicksight-setting](docs/asset/quicksight-setting.png)
![quicksight-sentiment](docs/asset/quicksight-sentiment.png)
![quicksight-syntax](docs/asset/quicksight-syntax.png)
![quicksight-entities](docs/asset/quicksight-entities.png)

## Cleanup

```bash
sh script/destroy_stacks.sh config/app-config-dev.json
```

Because of removal policies, some resources (for example S3 buckets and DynamoDB data) may need manual cleanup.