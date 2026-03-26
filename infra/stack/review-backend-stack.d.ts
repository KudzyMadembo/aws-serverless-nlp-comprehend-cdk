import * as base from '../../lib/template/stack/base/base-stack';
import { AppContext } from '../../lib/template/app-context';
import { StackConfig } from '../../lib/template/app-config';
interface LambdaConfig {
    LambdaFuncName: string;
    LambdaFuncMemory: number;
    LambdaFuncCode: string;
    LambdaFuncHandler: string;
}
interface DdbConfig {
    DdbTableName: string;
    DdbTablePartitionKey: string;
    DdbTableSortKey: string;
}
export interface ReviewBackendStackConfig extends StackConfig {
    LambdaConfig: LambdaConfig;
    DdbConfig: DdbConfig;
}
export declare class ReviewBackendStack extends base.BaseStack {
    constructor(appContext: AppContext, stackConfig: ReviewBackendStackConfig);
    private nagSuppress;
}
export {};
