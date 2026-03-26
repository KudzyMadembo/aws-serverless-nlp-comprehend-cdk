#!/usr/bin/env node
import 'source-map-support/register';
import { AwsSolutionsChecks } from 'cdk-nag'
import { Aspects } from 'aws-cdk-lib';

import { AppContext, AppContextError } from '../lib/template/app-context';

import { ReviewBackendStack } from './stack/review-backend-stack'
import { ApiGatewayStack } from './stack/api-gateway-stack'
import { ReviewAnalysisStack } from './stack/review-analysis-stack'
import { ReviewDashboardStack } from './stack/review-dashboard-stack'


try {
    const context = new AppContext({
        appConfigFileKey: 'APP_CONFIG',
    });

    if (context.appConfig.Global.CdkNagEnable) {
        Aspects.of(context.cdkApp).add(new AwsSolutionsChecks({ verbose: true }))
    }

    new ReviewBackendStack(context, context.appConfig.Stack.ReviewBackend);
    new ApiGatewayStack(context, context.appConfig.Stack.ApiGateway);
    new ReviewAnalysisStack(context, context.appConfig.Stack.ReviewAnalysis);
    new ReviewDashboardStack(context, context.appConfig.Stack.ReviewDashboard);
} catch (error) {
    if (error instanceof AppContextError) {
        console.error('[ContextError]:', error.message);
    } else {
        console.error('[UnhandledError]:', error);
    }
}
