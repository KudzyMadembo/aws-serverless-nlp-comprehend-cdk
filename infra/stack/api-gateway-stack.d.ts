import * as base from '../../lib/template/stack/base/base-stack';
import { AppContext } from '../../lib/template/app-context';
import { StackConfig } from '../../lib/template/app-config';
interface ResourceMapping {
    ResourceName: string;
    LambdaFuncName: string;
    Methods: string[];
}
interface ApiConfig {
    ApiGatewayName: string;
    ResourceMapping: ResourceMapping[];
}
interface CognitoConfig {
    CognitoUserPoolName: string;
}
interface WafConfig {
    WebAclName: string;
    WafAwsManagedRules: string[];
}
export interface ApiGatewayStackConfig extends StackConfig {
    ApiConfig: ApiConfig;
    CognitoConfig: CognitoConfig;
    WafConfig: WafConfig;
}
export declare class ApiGatewayStack extends base.BaseStack {
    private credentialRole;
    constructor(appContext: AppContext, stackConfig: ApiGatewayStackConfig);
    private getCredentialRole;
    private createDefaultHandler;
    private createWafwebaclProps;
    private addCorsOptions;
    private nagSuppressIAM5;
    private nagSuppressCOG2;
}
export {};
