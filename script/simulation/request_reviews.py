import os
import time
import argparse
import json
import requests
import pandas as pd
import boto3


"""
Usage:
python3 script/simulation/request_reviews.py --profile [aws profile] --url [APIGateway URL + /review] --pool [cognito user pool client id] --id [user id] --pw [user password]
"""


def get_id_token(user_pool_client_id, username, password) -> str:
    client = boto3.client('cognito-idp')
    response = client.initiate_auth(
        AuthFlow='USER_PASSWORD_AUTH',
        AuthParameters={
            'USERNAME': username,
            'PASSWORD': password
        },
        ClientId=user_pool_client_id
    )
    print('IdToken', response['AuthenticationResult']['IdToken'])
    return response['AuthenticationResult']['IdToken']


def post_review(api_url: str, token: str, payload: dict):
    headers = {
        'content-type': "application/json", 
        # API Gateway Cognito authorizer expects the raw JWT token.
        'Authorization': token
        }
    response = requests.request("POST", api_url, data=json.dumps(payload), headers=headers)
    print('response===>', response)
    

def replay_small_text_file(url: str, token: str, input_path: str, count):
    with open(input_path) as f:
        lines = f.readlines()
        for index, line in enumerate(lines):
            line = line.strip()
            print(index, line)
            
            post_review(url, token, {
                'Action': 'write',
                'ProductId': 'id-001',
                'Review': line
            })
            
            if index == count:
                break


def replay_large_csv(url: str, token: str, input_path: str, product_id: str):
    data = pd.read_csv(input_path, keep_default_na=False)
    for index, row in data.iterrows():
        if product_id == row['product_id']:
            print(index, row['product_id'], row['review_body'])
            post_review(url, token, {
                'Action': 'write',
                'ProductId': 'id-001',
                'Review': row['review_body']
            })


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument('--profile', type=str)
    parser.add_argument('--url', type=str)
    parser.add_argument('--pool', type=str)
    parser.add_argument('--id', type=str)
    parser.add_argument('--pw', type=str)
    args, _ = parser.parse_known_args()
    return args


if __name__ == '__main__':
    args = parse_args()
    
    os.environ['AWS_PROFILE'] = args.profile
    
    token = get_id_token(args.pool, args.id, args.pw)
    
    for index in range(0, 1):
        replay_large_csv(args.url, token, 'script/simulation/data/amazon-review-toy-B002LHA74O.csv', 'B002LHA74O')
        print(f'[{index + 1}]-----------------------')
        time.sleep(10)
    