import * as base from '../../lib/template/stack/base/base-stack';
import { AppContext } from '../../lib/template/app-context';
export declare enum ApiGatewayAlarmType {
    OverallCall = 0,
    Error4xxCall = 1,
    Error5xxCall = 2
}
export interface ApiGatewayAlarmProps {
    alarmType: ApiGatewayAlarmType;
    alarmThreshold: number;
    subscriptionEmails: string[];
}
export interface RestApisWidgetProps {
    widgetName: string;
    restApisName: string;
    alarms?: ApiGatewayAlarmProps[];
}
export declare class ReviewDashboardStack extends base.BaseStack {
    private readonly dashboard;
    constructor(appContext: AppContext, stackConfig: any);
    private createApiGatewayWidget;
    private createBackendWidget;
    private createAnalysisWidget;
    private createWidgetAlarmAction;
    private createLambdaWidget;
    private createCognitoWidget;
    private addDdbWidgets;
    private createKinesisStreamWidget;
    private createKinesisHoseWidget;
    private nagSuppress;
}
