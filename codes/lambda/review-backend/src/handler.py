import json
import os
import random
import time
import uuid
from datetime import datetime, timedelta
from decimal import Decimal

import boto3
from botocore.exceptions import ClientError


SIMULATE_RANDOM_DATE = True
DATE_ID_FORMAT = "%Y/%m/%d %H:%M:%S"

TABLE_NAME = os.environ.get("TABLE_NAME", "ReviewServiceDev-ReviewBackendStack-ReviewHistoryTable")
TABLE_PARTITION = os.environ.get("TABLE_PARTITION", "ProductId")
TABLE_SORT = os.environ.get("TABLE_SORT", "ReviewId")

_comprehend_client = None
_ddb_table = None


def comprehend_client():
    global _comprehend_client
    if _comprehend_client is None:
        _comprehend_client = boto3.client("comprehend")
    return _comprehend_client


def review_table():
    global _ddb_table
    if _ddb_table is None:
        ddb_resource = boto3.Session().resource("dynamodb")
        _ddb_table = ddb_resource.Table(TABLE_NAME)
    return _ddb_table


def validate_request(payload) -> bool:
    has_product = "ProductId" in payload and len(payload["ProductId"]) > 0
    has_review = "Review" in payload and len(payload["Review"]) > 0

    if "Language" not in payload:
        payload["Language"] = "en"

    return has_product and has_review, payload


def detect_sentiment(review_text: str, language_code: str) -> dict:
    try:
        result = comprehend_client().detect_sentiment(
            Text=review_text,
            LanguageCode=language_code,
        )
        del result["ResponseMetadata"]
        return result
    except ClientError as err:
        print("[EXCEPT] detect_sentiment", err)
        raise err


def pick_timestamp(randomized: bool):
    if not randomized:
        return datetime.now()

    day_offset = random.randint(0, 15)
    direction = 1 if random.randint(0, 1) == 0 else -1
    return datetime.now() + timedelta(days=day_offset) * direction


def store_review(payload: dict, sentiment: dict) -> bool:
    now = pick_timestamp(SIMULATE_RANDOM_DATE)
    review_id_prefix = now.strftime(DATE_ID_FORMAT)
    unique_suffix = str(uuid.uuid1()).replace("-", "")

    item = {
        TABLE_PARTITION: payload["ProductId"],
        TABLE_SORT: f"{review_id_prefix}-{unique_suffix}",
        "Review": payload["Review"],
        "Timestamp": time.mktime(now.timetuple()),
        "Sentiment": sentiment,
    }
    try:
        review_table().put_item(
            Item=json.loads(json.dumps(item), parse_float=Decimal)
        )
        return True
    except ClientError as err:
        print("[EXCEPT] store_review", err)
        raise err


def handle(event, context):
    del context
    request_body = json.loads(event["body"])
    is_valid, normalized_request = validate_request(request_body)

    if is_valid:
        sentiment = detect_sentiment(normalized_request["Review"], normalized_request["Language"])
        store_review(normalized_request, sentiment)
        response_body = {
            "Status": "success",
            "Result": sentiment,
        }
    else:
        response_body = {
            "Status": "fail",
        }

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(response_body),
    }
