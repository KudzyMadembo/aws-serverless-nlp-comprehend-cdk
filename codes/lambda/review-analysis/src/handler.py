import json
import os
from decimal import Decimal

import boto3
from botocore.exceptions import ClientError


STREAM_NAME = os.environ.get("STREAM_NAME", "ReviewServiceDev-ReviewAnalysisStack-Stream")
STREAM_BATCH_SIZE = int(os.environ.get("STREAM_BATCH_SIZE", "10"))

_comprehend_client = None
_kinesis_client = None


def comprehend_client():
    global _comprehend_client
    if _comprehend_client is None:
        _comprehend_client = boto3.client("comprehend")
    return _comprehend_client


def kinesis_client():
    global _kinesis_client
    if _kinesis_client is None:
        _kinesis_client = boto3.client("kinesis")
    return _kinesis_client


def detect_and_publish(batch_rows: list):
    review_texts = [row["Review"] for row in batch_rows]
    try:
        comprehend = comprehend_client()
        entities_result = comprehend.batch_detect_entities(
            TextList=review_texts,
            LanguageCode="en",
        )
        syntax_result = comprehend.batch_detect_syntax(
            TextList=review_texts,
            LanguageCode="en",
        )

        payload_rows = []
        for idx, _text in enumerate(review_texts):
            batch_rows[idx]["Entities"] = json.loads(
                json.dumps(entities_result["ResultList"][idx]["Entities"]),
                parse_float=Decimal,
            )
            batch_rows[idx]["Syntax"] = json.loads(
                json.dumps(syntax_result["ResultList"][idx]["SyntaxTokens"]),
                parse_float=Decimal,
            )
            payload_rows.append(
                {
                    "Data": json.dumps(batch_rows[idx], default=str),
                    "PartitionKey": batch_rows[idx]["ProductId"],
                }
            )

        kinesis_client().put_records(
            StreamName=STREAM_NAME,
            Records=payload_rows,
        )
    except ClientError as err:
        print("[EXCEPT] detect_and_publish", err)
        raise err


def process_in_batches(rows: list):
    window = []
    for row in rows:
        window.append(row)
        if len(window) == STREAM_BATCH_SIZE:
            detect_and_publish(window)
            window.clear()

    if window:
        detect_and_publish(window)


def handle(event, context):
    del context
    records_to_process = []
    for record in event["Records"]:
        if record["eventSource"] == "aws:dynamodb" and record["eventName"] == "INSERT":
            new_image = record["dynamodb"]["NewImage"]
            sentiment_map = new_image["Sentiment"]["M"]
            sentiment = {
                "Sentiment": sentiment_map["Sentiment"]["S"],
                "SentimentScore": {
                    "Neutral": sentiment_map["SentimentScore"]["M"]["Neutral"]["N"],
                    "Negative": sentiment_map["SentimentScore"]["M"]["Negative"]["N"],
                    "Positive": sentiment_map["SentimentScore"]["M"]["Positive"]["N"],
                    "Mixed": sentiment_map["SentimentScore"]["M"]["Mixed"]["N"],
                },
            }
            records_to_process.append(
                {
                    "ProductId": new_image["ProductId"]["S"],
                    "ReviewId": new_image["ReviewId"]["S"],
                    "Timestamp": new_image["Timestamp"]["N"],
                    "Review": new_image["Review"]["S"],
                    "Sentiment": sentiment,
                }
            )

    process_in_batches(records_to_process)
