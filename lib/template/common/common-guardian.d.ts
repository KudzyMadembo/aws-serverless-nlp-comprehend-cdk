import { Construct } from 'constructs';
import * as cdk from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
export interface ICommonGuardian {
    createSecureS3Bucket(props: SecureS3BucketProps): s3.Bucket;
}
export interface CommonGuardianProps {
    stackName: string;
    projectPrefix: string;
    construct: Construct;
    env: cdk.Environment;
    variables: any;
}
export interface SecureS3BucketProps {
    bucketId: string;
    baseName?: string;
    bucketName?: string;
    versioned?: boolean;
    enforceSSL?: boolean;
    encryption?: s3.BucketEncryption;
    serverAccessLogsEnable?: boolean;
    serverAccessLogsBucket?: s3.IBucket;
    serverAccessLogsPrefix?: string;
}
export declare class CommonGuardian implements ICommonGuardian {
    protected stackName: string;
    protected projectPrefix: string;
    protected props: CommonGuardianProps;
    constructor(props: CommonGuardianProps);
    private createS3BucketName;
    createSecureS3Bucket(props: SecureS3BucketProps): s3.Bucket;
}
