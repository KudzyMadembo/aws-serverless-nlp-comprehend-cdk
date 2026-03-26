#!/bin/sh

# Usage:
# sh script/simulation/create_user.sh [aws profile] [user id] [password] [cognito user pool id]

export AWS_PROFILE=$1
export USER_NAME=$2
export PASS_WORD=$3
export USER_POOL_ID=$4


# Step 1: create a user with a temporary password
aws cognito-idp admin-create-user \
  --user-pool-id $USER_POOL_ID \
  --username $USER_NAME \
  --temporary-password $PASS_WORD \

# Step 2: set the password as permanent
aws cognito-idp admin-set-user-password \
  --user-pool-id $USER_POOL_ID \
  --username $USER_NAME \
  --password $PASS_WORD \
  --permanent