# Class Presentation Notes

This file gives you a narration script for what happens in the project and where to point in code.
It is written for mixed audiences (both coders and non-coders).

## 0) How To Present This (for your team)

- If someone is not technical, focus on:
  - Problem -> Solution -> Business value.
  - "What happens to one review from start to finish."
  - Dashboard and outcomes (speed, automation, visibility).
- If someone is technical, add:
  - Stack-by-stack architecture.
  - Security/auth details.
  - Data pipeline and analytics design.
- Recommended speaking split:
  - Person A: Problem and architecture (high level)
  - Person B: API/auth and backend sentiment
  - Person C: Streaming analytics and monitoring
  - Person D: Demo + lessons learned + cost controls

## 0.1) 30-second Opening Script

"We built a serverless review analysis platform on AWS. A user submits a product review through a secure API, our backend analyzes sentiment in real time, and then a streaming pipeline enriches the data with entity and syntax analysis for dashboards and reporting. Everything is deployed with infrastructure-as-code using AWS CDK."

## 1) Infrastructure Entry Point

- File: `infra/app-main.ts`
- What to say:
  - "This is the CDK app entrypoint."
  - "It creates 4 stacks in order: backend, API/auth, analysis, and monitoring."
  - "All infrastructure is provisioned through code, not manual console setup."
  - "This improves repeatability: every teammate gets the same environment."

## 2) Backend Stack (Data Ingestion)

- File: `infra/stack/review-backend-stack.ts`
- What is created:
  - DynamoDB table for review history (`ProductId`, `ReviewId`)
  - DynamoDB Streams enabled (`NEW_IMAGE`) for downstream processing
  - Backend Lambda connected to DynamoDB write path
  - IAM permission for `comprehend:DetectSentiment`
- Runtime behavior:
  - API review request hits backend Lambda
  - Lambda calls Comprehend sentiment API
  - Lambda stores review + sentiment in DynamoDB
- Non-coder explanation:
  - "Think of this as the intake desk."
  - "A review comes in, gets a quick sentiment label (positive/negative/etc.), then gets saved."
  - "Saving to DynamoDB automatically triggers the next analysis stage."

## 3) API and Authentication Stack

- File: `infra/stack/api-gateway-stack.ts`
- What is created:
  - API Gateway (REST endpoint)
  - Cognito User Pool + User Pool Client
  - WAF rules attached to API Gateway
  - Route mapping from `/review` to backend Lambda
- Runtime behavior:
  - Client authenticates with Cognito
  - Client calls API Gateway with token
  - API Gateway invokes Lambda integration
- Non-coder explanation:
  - "Cognito is the login gate."
  - "API Gateway is the front door."
  - "WAF is the security guard filtering suspicious traffic."

## 4) Analysis Stack (Streaming + Analytics)

- File: `infra/stack/review-analysis-stack.ts`
- What is created:
  - S3 bucket for analytics data lake storage
  - Glue database and schema table
  - Kinesis stream + Firehose delivery stream -> S3
  - Analysis Lambda subscribed to DynamoDB Stream
  - Athena workgroup and saved queries
  - QuickSight IAM role
- Runtime behavior:
  - New DynamoDB insert triggers analysis Lambda
  - Lambda batches records, runs Comprehend entity/syntax APIs
  - Lambda pushes enriched records to Kinesis
  - Firehose writes to S3 in query-friendly format (Parquet)
  - Athena queries generate sentiment/entity/syntax tables
- Non-coder explanation:
  - "After the first sentiment check, we do deeper language analysis in the background."
  - "Kinesis is the moving conveyor belt for events."
  - "S3 is long-term storage, Athena is SQL queries on that storage."
  - "This lets us answer questions like: 'What entities are most mentioned in negative reviews?'"

## 5) Dashboard Stack (Operations and Monitoring)

- File: `infra/stack/review-dashboard-stack.ts`
- What is created:
  - CloudWatch dashboard widgets for Cognito, API, Lambda, DynamoDB, Kinesis, Firehose
  - CloudWatch alarms
  - SNS email subscriptions for alert notifications
- Runtime behavior:
  - During simulation/load, dashboard shows request count, latency, errors, throttles, stream throughput, and delivery health.
- Non-coder explanation:
  - "This is the operations control panel."
  - "If something degrades (errors spike), alarms can email the team."

## 6) Lambda Source Code Pointers

- `codes/lambda/review-backend/src/handler.py`
  - Validates request payload
  - Runs sentiment analysis
  - Writes item to DynamoDB
- `codes/lambda/review-analysis/src/handler.py`
  - Parses DynamoDB Stream insert events
  - Runs batch entity and syntax detection
  - Publishes enriched records to Kinesis
- What to emphasize:
  - "Backend Lambda is real-time response path."
  - "Analysis Lambda is asynchronous enrichment path."
  - "This split keeps user-facing API fast."

## 7) Deployment and Demo Flow

- Setup: `script/setup_initials.sh config/app-config-dev.json`
- Deploy: `script/deploy_stacks.sh config/app-config-dev.json`
- Create user: `script/simulation/create_user.sh ...`
- Send sample reviews: `script/simulation/request_reviews.py ...`
- Observe:
  - CloudWatch Dashboard
  - Athena saved queries
  - QuickSight (manual dashboard setup using created role)

## 7.1) Beginner-Friendly Live Demo Script (5-7 min)

1. "Here is the architecture diagram. We have API -> Lambda -> DynamoDB -> Stream -> Kinesis -> S3 -> Athena."
2. "We create/login a Cognito user."
3. "We send a few reviews to the `/review` API endpoint."
4. "We show API success responses (real-time sentiment path)."
5. "We open CloudWatch Dashboard and show live request/activity metrics."
6. "We open Athena saved queries and run one table/query."
7. "We explain how this data can power BI in QuickSight."

## 7.2) Speaking Notes for Non-Coders (plain language)

- Sentiment Analysis:
  - "Classifies whether text is positive, negative, neutral, or mixed."
- Entities Analysis:
  - "Finds named things in text, like brands, places, products, people."
- Syntax Analysis:
  - "Breaks sentence structure into parts (nouns, verbs, etc.)."
- Serverless:
  - "No server management; AWS scales automatically."
- Infrastructure as Code:
  - "Environment is created from code, so setup is consistent."

## 7.3) Example Story You Can Tell

"Imagine 10,000 users leaving product reviews in one hour. Our API can securely receive those reviews, classify sentiment instantly, and stream deeper analysis in the background without us managing servers. The business can quickly detect issues, like repeated negative mentions about shipping or product quality."

## 8) Cost and Operations Talking Points

- Cost controls you can mention:
  - "We use serverless pay-per-use services."
  - "We keep test traffic small during demos."
  - "We can destroy stacks after demos to stop charges."
  - "CloudWatch alarms and budgets help us avoid surprises."
- Operational reliability talking points:
  - "DLQs (dead-letter queues) capture failed events."
  - "CloudWatch dashboard centralizes visibility."
  - "IAM and Cognito provide access control."

## 8) One-Minute End-to-End Summary

"This project is a serverless NLP pipeline. Authenticated users submit reviews through API Gateway and Cognito. A backend Lambda stores the reviews in DynamoDB with sentiment from Comprehend. DynamoDB Streams triggers an analysis Lambda that extracts entities and syntax in batch mode, then sends enriched events through Kinesis and Firehose into S3. Glue and Athena make the data queryable, and CloudWatch/SNS provide monitoring and alerting."

## 9) Q&A Cheat Sheet

- Q: "Why not do all analysis in one Lambda?"
  - A: "Splitting real-time and batch paths keeps API latency low and scales better."
- Q: "Why use DynamoDB Streams?"
  - A: "It automatically emits changes so downstream analysis reacts to new data."
- Q: "Why Athena instead of a database server?"
  - A: "Athena queries S3 directly, so no server to manage for analytics."
- Q: "What happens if processing fails?"
  - A: "Failed records can go to SQS dead-letter queues for retry/investigation."
- Q: "Is it secure?"
  - A: "Cognito handles auth, API Gateway + WAF protect entry, IAM scopes permissions."

## 10) 2-Minute Version (Quick Class Pitch)

Script:
"Today I’m showing a serverless NLP pipeline on AWS. A user submits a product review through API Gateway, and they authenticate with Cognito. Our backend Lambda calls Amazon Comprehend for sentiment analysis and saves the review plus sentiment into DynamoDB.

After that, DynamoDB Streams triggers a second Lambda that enriches the review with more language understanding: entities and syntax. Those enriched events are sent through Kinesis and stored in S3 in a query-friendly format.

Then Glue and Athena let us query the stored data like normal tables, and QuickSight provides dashboards for reporting and exploration. Finally, CloudWatch and SNS give us monitoring and alerting so we can see when traffic or processing fails. The key benefit is that we don’t manage servers, and the whole environment is deployed consistently using AWS CDK."

One-line takeaway:
"Real-time review sentiment, plus deeper language analysis, plus dashboards—built fully with infrastructure-as-code."

## 11) Slide-by-Slide Speaker Script (8 Slides)

Slide 1: Title / Goal
"This project builds a real-time review analysis system using AWS. The goal is to take text from users, run AI analysis with Amazon Comprehend, and produce analytics dashboards automatically."

Slide 2: Architecture Overview
"A review flows through multiple AWS services. First, it goes into a secure API. Then we store raw data in DynamoDB. Next, streaming processing enriches the data. Finally, analytics are queried with Athena and visualized with QuickSight."

Slide 3: Stack 1 - Backend (Ingestion + Sentiment)
Point to `infra/stack/review-backend-stack.ts` and `codes/lambda/review-backend/src/handler.py`.
"The backend stack creates DynamoDB and a Lambda function. When a review is submitted, the backend Lambda calls Comprehend sentiment and stores the review and sentiment. DynamoDB Streams later triggers further analysis."

Slide 4: Stack 2 - API + Authentication
Point to `infra/stack/api-gateway-stack.ts`.
"API Gateway is our front door, and Cognito is our login gate. WAF adds extra security. The `/review` endpoint forwards authorized requests to the backend Lambda."

Slide 5: Stack 3 - Analysis (Entities + Syntax Streaming)
Point to `infra/stack/review-analysis-stack.ts` and `codes/lambda/review-analysis/src/handler.py`.
"The analysis Lambda processes DynamoDB stream events in batches. It calls Comprehend to detect entities and syntax tokens. Then it publishes enriched results into Kinesis, and the data is delivered into S3."

Slide 6: Analytics - Glue + Athena
Point to the analytics components inside the analysis stack.
"Glue defines the table structure for the stored data. Athena runs SQL queries directly over S3 and uses saved queries to produce sentiment and language-structure tables."

Slide 7: Dashboard + Monitoring
Point to `infra/stack/review-dashboard-stack.ts`.
"CloudWatch dashboards show operational metrics, and CloudWatch alarms send SNS notifications by email. This helps us monitor API health, Lambda behavior, and stream processing."

Slide 8: Demo Flow (What you’ll do live)
"We deploy the stacks, then create a Cognito user, then send a small set of reviews to the API. After a short time we check CloudWatch for live activity and Athena for generated tables. QuickSight can then visualize those results using the created QuickSight role."
