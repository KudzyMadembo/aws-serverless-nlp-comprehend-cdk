import * as base from '../../lib/template/stack/base/base-stack';
import { AppContext } from '../../lib/template/app-context';
import { StackConfig } from '../../lib/template/app-config';
interface LambdaConfig {
    LambdaFuncName: string;
    LambdaFuncMemory: number;
    LambdaFuncCode: string;
    LambdaFuncHandler: string;
    LambdaFuncBatch: number;
    LambdaFuncWindow: number;
    StreamBatchSize: string;
}
interface KinesisConfig {
    KinesisStreamName: string;
    KinesisFireHoseName: string;
    KinesisBucketName: string;
}
interface GlueConfig {
    GlueDatabaseName: string;
    GlueTableName: string;
}
interface AthenaConfig {
    AtheanGroupName: string;
    AtheanBucketName: string;
    AtheanQuerySentiment: string;
    AtheanQueryEntities: string;
    AtheanQuerySyntax: string;
}
export interface ReviewAnalysisStackConfig extends StackConfig {
    LambdaConfig: LambdaConfig;
    KinesisConfig: KinesisConfig;
    GlueConfig: GlueConfig;
    AthenaConfig: AthenaConfig;
}
export declare class ReviewAnalysisStack extends base.BaseStack {
    constructor(appContext: AppContext, stackConfig: ReviewAnalysisStackConfig);
    private createKinesisPipeline;
    private createDdbToLambda;
    private createAthenaResources;
    private createQuickSightRole;
    private createFireHoseRole;
    private createAthenaQueriesSentiment;
    private createAthenaQueriesEntities;
    private createAthenaQueriesSyntax;
    private loadTableSchemaColumns;
    private nagSuppress;
}
export {};
