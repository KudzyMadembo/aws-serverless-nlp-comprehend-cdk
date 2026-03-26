# Lecturer-Ready Report Section

## Project Details

This project presents a serverless Natural Language Processing (NLP) solution on Amazon Web Services (AWS) for automated customer review intelligence. The system is designed to ingest review text, perform near real-time sentiment detection, and execute deeper asynchronous linguistic analysis to support downstream analytics and reporting.

The primary objective is to demonstrate practical cloud computing competencies through the implementation of a production-style architecture that is scalable, secure, and observable. Specifically, the project addresses the challenge of extracting actionable insights from high volumes of unstructured user feedback without managing traditional server infrastructure. By combining managed AWS services with infrastructure-as-code practices, the solution provides both operational efficiency and analytical value.

The need addressed by this system is common across digital products and e-commerce environments: decision-makers require rapid visibility into customer sentiment trends, frequently mentioned entities, and language patterns associated with negative user experience. Manual review of such data is inefficient and non-scalable; therefore, automated cloud-native processing is required.

## AWS Services Used

The implementation integrates multiple AWS services, each selected for a specific architectural responsibility:

- AWS CDK (Cloud Development Kit): Used to define and provision all cloud resources as code, ensuring repeatable deployments and environment consistency.
- Amazon API Gateway: Provides the managed REST API entry point for review submissions.
- Amazon Cognito: Handles user authentication and secures API access.
- AWS WAF: Protects API endpoints through managed web ACL rules.
- AWS Lambda: Executes serverless application logic in both the real-time ingestion path and asynchronous analysis path.
- Amazon Comprehend: Performs NLP operations including sentiment detection, entity recognition, and syntax analysis.
- Amazon DynamoDB: Stores incoming review records and initial sentiment results.
- DynamoDB Streams: Emits change events from DynamoDB to trigger downstream analytics processing.
- Amazon Kinesis Data Streams: Transports enriched events in a scalable streaming channel.
- Amazon Kinesis Data Firehose: Buffers, transforms, and delivers stream data to S3.
- Amazon S3: Serves as durable data lake storage for analytics outputs and query results.
- AWS Glue Data Catalog: Defines database and table metadata for structured querying of S3 data.
- Amazon Athena: Enables serverless SQL analytics using data catalog definitions.
- Amazon QuickSight: Supports dashboarding and visualization of query-derived insights.
- Amazon CloudWatch: Provides centralized metrics dashboards and alarms for operational monitoring.
- Amazon SNS: Sends alert notifications (for example, by email) when alarm thresholds are exceeded.

These services were selected to maximize managed capability, reduce operational overhead, and reflect modern cloud-native design patterns within the scope of an academic project.

## Implementation

The architecture is implemented as a multi-stack CDK application with clear separation of concerns:

1. Backend stack (ingestion and sentiment):  
   A Lambda function receives API requests, calls Amazon Comprehend for immediate sentiment classification, and writes the review plus sentiment output into DynamoDB.

2. API and authentication stack (access layer):  
   API Gateway exposes the review endpoint; Cognito enforces authentication; WAF rules provide an additional security layer against malicious traffic.

3. Analysis stack (asynchronous NLP and data pipeline):  
   DynamoDB Streams triggers a second Lambda function, which performs batch entity and syntax analysis via Comprehend. Enriched records are pushed to Kinesis Data Streams and delivered to S3 through Firehose, with data format optimization for analytics.

4. Analytics and monitoring stack:  
   Glue catalogs S3 data structures, Athena workgroups and named queries support ad hoc and repeatable analysis, and CloudWatch dashboards and alarms with SNS notifications provide observability and operational alerting. A QuickSight access role is provisioned for BI integration.

Deployment follows a defined sequence to satisfy stack dependencies, after which simulation scripts are used to generate authenticated review traffic and validate system behavior through logs, metrics, and query results.

## Challenges and Solutions

Challenge 1: balancing API responsiveness with NLP depth  
Running all language analysis synchronously would increase endpoint latency and degrade user experience.  
Solution: the project separates processing into synchronous (sentiment) and asynchronous (entities/syntax) paths using DynamoDB Streams and event-driven Lambda execution.

Challenge 2: securing public API access  
Exposed APIs require robust authentication and perimeter control.  
Solution: Cognito-based identity controls, API Gateway integration, and WAF managed rules were applied to ensure authorized and protected access.

Challenge 3: coordinating multi-service observability  
In distributed serverless systems, failures can occur across several integration points.  
Solution: CloudWatch dashboards were configured for API, Lambda, DynamoDB, Kinesis, and Firehose metrics, with SNS-triggered alarms to enable proactive incident response.

Challenge 4: cost management under educational and free-tier constraints  
Some analytics and streaming services may incur charges if overused.  
Solution: testing was performed with controlled traffic volumes, short demonstration windows, and post-demo stack teardown to minimize unnecessary consumption.

## Conclusion

This project demonstrates a complete cloud-native, serverless analytics architecture that applies AWS managed services to a realistic NLP use case. It evidences key cloud computing competencies: infrastructure as code, secure API design, event-driven processing, scalable data pipelines, and operational monitoring.

From an academic perspective, the implementation deepened practical understanding of how independent AWS services are composed into a cohesive system that is both technically sound and aligned with real-world business needs. The project also highlighted architectural trade-offs, particularly latency, security, observability, and cost, and showed how these can be addressed using AWS best practices.
