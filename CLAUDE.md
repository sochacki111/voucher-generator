# Voucher Generator - AI Assistant Guide

## Project Overview

**Voucher Generator** is an AWS serverless application that automates the process of generating temporary email aliases (via Addy.io) and subscribing them to the Auchan newsletter to collect vouchers. The system runs automatically on a daily schedule and can also be triggered via API.

### Key Features
- Automatic email alias generation using Addy.io API
- Newsletter subscription to Auchan promotional emails
- Daily automated execution at 10:00 UTC (before noon Polish time)
- REST API endpoints with API key authentication
- AWS Step Functions orchestration for reliable workflow execution
- Comprehensive logging and error handling

## Architecture

### AWS Services Stack
- **AWS Lambda**: Serverless compute for business logic (2 functions)
- **AWS Step Functions**: Workflow orchestration between Lambda functions
- **API Gateway (REST)**: HTTP endpoints with API key authentication
- **EventBridge**: Daily scheduled triggers (cron: `0 10 * * ? *`)
- **CloudWatch**: Centralized logging and monitoring
- **IAM**: Fine-grained permissions and roles

### Infrastructure Pattern
- **Infrastructure as Code**: All resources defined in Terraform
- **Deployment Region**: `eu-central-1` (Frankfurt)
- **Runtime**: Node.js 18.x
- **Deployment Package**: Single ZIP containing compiled code + dependencies

## Repository Structure

```
voucher-generator/
├── src/
│   └── features/                          # Feature-based organization
│       ├── generate-email-alias/
│       │   └── lambda/
│       │       └── index.ts               # Email alias generation Lambda
│       └── subscribe-auchan-newsletter/
│           └── lambda/
│               └── index.ts               # Newsletter subscription Lambda
├── infra/
│   ├── main.tf                            # Complete Terraform configuration
│   ├── step-function-definition.json      # Step Functions state machine
│   └── .terraform.lock.hcl                # Terraform dependency lock
├── package.json                           # Node.js dependencies & scripts
├── tsconfig.json                          # TypeScript configuration
├── eslint.config.mts                      # ESLint configuration
├── .gitignore                             # Git ignore patterns
└── CLAUDE.md                              # This file
```

### Directory Conventions
- **Feature-based structure**: Each feature lives in `src/features/{feature-name}/`
- **Lambda handlers**: Located at `src/features/{feature-name}/lambda/index.ts`
- **Compiled output**: All TypeScript compiles to `dist/` directory
- **Infrastructure**: Single `infra/` directory with Terraform files

## Lambda Functions

### 1. Generate Email Alias
**Handler**: `dist/generate-email-alias/lambda/index.handler`
**File**: `src/features/generate-email-alias/lambda/index.ts:7`

**Purpose**: Creates a new temporary email alias using Addy.io API

**Environment Variables**:
- `ADDY_API_KEY`: Bearer token for Addy.io authentication
- `BASE_URL`: Addy.io API base URL (default: `https://app.addy.io/api/v1`)
- `NODE_ENV`: Environment identifier (production)

**API Request**:
```typescript
POST ${BASE_URL}/aliases
Headers:
  Authorization: Bearer ${ADDY_API_KEY}
  Content-Type: application/json
Body:
  {
    "domain": "anonaddy.com",
    "format": "random_characters"  // Options: uuid, random_characters, custom, random_words
  }
```

**Return Format** (API Gateway):
```json
{
  "statusCode": 200,
  "headers": { "Content-Type": "application/json" },
  "body": "{\"message\":\"Alias created successfully\",\"alias\":{...},\"requestId\":\"...\"}"
}
```

**Error Handling**: Returns detailed error info including status code, message, and API response data

### 2. Subscribe Auchan Newsletter
**Handler**: `dist/subscribe-auchan-newsletter/lambda/index.handler`
**File**: `src/features/subscribe-auchan-newsletter/lambda/index.ts:11`

**Purpose**: Subscribes an email address to Auchan newsletter for vouchers

**Environment Variables**:
- `AUCHAN_API_URL`: Full URL to Auchan subscription endpoint
- `AUCHAN_API_KEY`: API key for Gravitee gateway authentication
- `NODE_ENV`: Environment identifier (production)

**Input Format** (from Step Function):
```typescript
{
  "email": "alias@anonaddy.com"  // Required
}
```

**API Request**:
```typescript
POST ${AUCHAN_API_URL}
Headers:
  X-Gravitee-Api-Key: ${AUCHAN_API_KEY}
  Content-Type: application/json
Body:
  {
    "email": "alias@anonaddy.com",
    "subscriptions": ["SUBSCRIPTION_TYPE_EMAIL_STORE"],
    "newsletters": [{ "code": "SUBSCRIPTION_TYPE_EMAIL_STORE" }]
  }
```

**Return Format** (Step Function):
```typescript
{
  statusCode: 200,
  message: "Successfully subscribed to Auchan newsletter",
  email: string,
  auchanResponse: any,
  requestId: string
}
```

**Error Handling**: Throws error on failure (caught by Step Function error handler)

## Step Functions Workflow

**State Machine**: `voucher-generator-workflow`
**Definition**: `infra/step-function-definition.json:2`

### Workflow States

1. **GenerateEmailAlias** (Task)
   - Invokes generate email alias Lambda
   - Stores result in `$.aliasResult`
   - On error: Goes to HandleError state

2. **ParseAliasResponse** (Pass)
   - Parses JSON response body from API Gateway response
   - Extracts: `States.StringToJson($.aliasResult.body)`
   - Stores in `$.parsedAlias`

3. **ExtractEmail** (Pass)
   - Extracts email from nested response structure
   - Path: `$.parsedAlias.body.alias.data.email`
   - Prepares input for subscription Lambda

4. **SubscribeAuchanNewsletter** (Task)
   - Invokes subscription Lambda with extracted email
   - Stores result in `$.subscriptionResult`
   - On error: Goes to HandleError state

5. **Success** (Pass - End State)
   - Returns success status with both results
   - Final output includes alias data and subscription result

6. **HandleError** (Pass - End State)
   - Catches all errors from any task
   - Returns error details for debugging

### Workflow Triggers

**API Gateway**: Manual execution via POST to `/voucher-workflow`
**EventBridge**: Automated daily execution at 10:00 UTC
```
Schedule: cron(0 10 * * ? *)
Input: {"source": "scheduled-daily", "triggeredAt": "$.time"}
```

## API Endpoints

**Base URL**: Output from `terraform output api_gateway_url`
**Authentication**: API key in `x-api-key` header
**Get API Key**: `terraform output -raw api_key` (sensitive output)

### Endpoints

#### 1. Generate Email Alias (Direct Lambda Invocation)
```bash
POST /generate-email-alias
Headers:
  x-api-key: <api-key>
  Content-Type: application/json
Body:
  {
    "alias": "test-alias"  # Optional, not currently used by handler
  }
```

#### 2. Voucher Workflow (Step Function Execution)
```bash
POST /voucher-workflow
Headers:
  x-api-key: <api-key>
  Content-Type: application/json
Body:
  {
    "alias": "test-alias"  # Optional metadata
  }
```

### Rate Limits (Usage Plan)
- **Rate**: 100 requests/second
- **Burst**: 200 requests
- **Quota**: 10,000 requests/month

### API Gateway Configuration
- **Type**: REST API (v1) with native API key support
- **Integration Types**:
  - `/generate-email-alias`: AWS_PROXY (direct Lambda)
  - `/voucher-workflow`: AWS (Step Functions StartExecution)
- **Logging**: Full execution logs and access logs to CloudWatch
- **Stage**: `prod`

## Development Workflow

### Prerequisites
- Node.js 18.x or later
- npm
- Terraform >= 1.0
- AWS CLI configured with appropriate credentials
- AWS account with permissions for Lambda, Step Functions, API Gateway, IAM, EventBridge

### Local Development Setup

1. **Clone repository**:
   ```bash
   git clone https://github.com/sochacki111/voucher-generator.git
   cd voucher-generator
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Create Terraform variables** (`infra/terraform.tfvars`):
   ```hcl
   ADDY_API_KEY     = "your-addy-api-key"
   AUCHAN_API_URL   = "https://auchan-api-endpoint.com/subscribe"
   AUCHAN_API_KEY   = "your-auchan-api-key"
   aws_region       = "eu-central-1"  # Optional, defaults to eu-central-1
   project_name     = "voucher-generator"  # Optional
   BASE_URL         = "https://app.addy.io/api/v1"  # Optional
   ```

### Build & Deploy Commands

**Build TypeScript**:
```bash
npm run build
# Compiles src/**/*.ts → dist/**/*.js
```

**Package for Lambda**:
```bash
npm run package
# 1. Runs TypeScript build
# 2. Removes old lambda-deployment.zip
# 3. Creates new ZIP with: dist/, node_modules/, package*.json
```

**Deploy to AWS**:
```bash
npm run deploy
# 1. Packages Lambda (npm run package)
# 2. Runs terraform apply -auto-approve in infra/
# 3. Deploys all AWS resources
```

**Terraform Operations**:
```bash
cd infra

# Initialize Terraform
terraform init

# Plan changes
terraform plan

# Apply changes
terraform apply

# View outputs
terraform output
terraform output -raw api_key  # Get sensitive API key

# Destroy all resources
terraform destroy
```

### Making Code Changes

#### Adding a New Lambda Function

1. **Create feature directory**:
   ```bash
   mkdir -p src/features/new-feature/lambda
   ```

2. **Create handler** (`src/features/new-feature/lambda/index.ts`):
   ```typescript
   import { Context } from 'aws-lambda';

   export const handler = async (event: any, context: Context) => {
     console.log("Event:", JSON.stringify(event, null, 2));
     // Your logic here
     return {
       statusCode: 200,
       message: "Success"
     };
   };
   ```

3. **Update Terraform** (`infra/main.tf`):
   ```hcl
   resource "aws_lambda_function" "new_feature" {
     filename         = data.local_file.lambda_zip.filename
     function_name    = "${var.project_name}-new-feature"
     role             = aws_iam_role.lambda_role.arn
     handler          = "dist/new-feature/lambda/index.handler"
     runtime          = "nodejs18.x"
     timeout          = 30
     memory_size      = 256

     source_code_hash = filebase64sha256(data.local_file.lambda_zip.filename)

     environment {
       variables = {
         NODE_ENV = "production"
         # Add your env vars
       }
     }
   }
   ```

4. **Deploy**:
   ```bash
   npm run deploy
   ```

#### Modifying Step Function Workflow

1. **Edit** `infra/step-function-definition.json`
2. **Add new states** or modify existing ones
3. **Update Terraform** if new Lambda functions are referenced
4. **Deploy**: `npm run deploy`

Note: Step Functions use `${variable_name}` templating for ARN injection

#### Adding API Endpoints

1. **Create API Gateway resource**:
   ```hcl
   resource "aws_api_gateway_resource" "new_endpoint" {
     rest_api_id = aws_api_gateway_rest_api.lambda_api.id
     parent_id   = aws_api_gateway_rest_api.lambda_api.root_resource_id
     path_part   = "new-endpoint"
   }
   ```

2. **Create method and integration** (see examples in `infra/main.tf:266-319`)
3. **Update deployment triggers** (`infra/main.tf:365-393`)
4. **Deploy**: `npm run deploy`

## Environment Variables & Secrets

### Required Terraform Variables
All sensitive values should be stored in `infra/terraform.tfvars` (git-ignored):

- `ADDY_API_KEY` (sensitive): Bearer token for Addy.io API authentication
- `AUCHAN_API_URL`: Full URL to Auchan newsletter subscription endpoint
- `AUCHAN_API_KEY` (sensitive): API key for Auchan/Gravitee gateway
- `BASE_URL` (optional): Addy.io base URL, defaults to production API
- `aws_region` (optional): AWS region, defaults to `eu-central-1`
- `project_name` (optional): Resource naming prefix, defaults to `voucher-generator`

### Lambda Environment Variables
Set automatically by Terraform during deployment:

**Generate Email Alias Lambda**:
- `NODE_ENV=production`
- `ADDY_API_KEY` (from Terraform var)
- `BASE_URL` (from Terraform var)

**Subscribe Auchan Newsletter Lambda**:
- `NODE_ENV=production`
- `AUCHAN_API_URL` (from Terraform var)
- `AUCHAN_API_KEY` (from Terraform var)

### Security Best Practices
- Never commit `terraform.tfvars` or `.env` files
- Use Terraform outputs with `sensitive = true` for secrets
- Rotate API keys periodically
- Review IAM policies for least privilege
- Monitor CloudWatch logs for unauthorized access

## Testing & Debugging

### Local Testing
Currently, no local testing framework is configured. Consider adding:
- Jest for unit tests
- AWS SAM CLI for local Lambda testing
- LocalStack for full AWS emulation

### Testing Deployed Functions

**Test via AWS Console**:
1. Lambda Console → Select function → Test tab
2. Step Functions Console → Start execution with test input
3. API Gateway Console → Test method execution

**Test via CLI**:
```bash
# Invoke Lambda directly
aws lambda invoke \
  --function-name voucher-generator-generate-email-alias \
  --payload '{}' \
  response.json

# Start Step Function execution
aws stepfunctions start-execution \
  --state-machine-arn $(terraform output -raw step_function_arn) \
  --input '{}'

# Test API Gateway endpoint
API_URL=$(cd infra && terraform output -raw api_gateway_url)
API_KEY=$(cd infra && terraform output -raw api_key)

curl -X POST $API_URL/voucher-workflow \
  -H "x-api-key: $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### Viewing Logs

**CloudWatch Log Groups**:
- Lambda (generate-email-alias): `/aws/lambda/voucher-generator-generate-email-alias`
- Lambda (subscribe-auchan): `/aws/lambda/voucher-generator-subscribe-auchan-newsletter`
- Step Functions: `/aws/vendedlogs/states/voucher-generator-workflow`
- API Gateway: `API-Gateway-Execution-Logs_{api-id}/prod`

**View logs via CLI**:
```bash
# Recent Lambda logs
aws logs tail /aws/lambda/voucher-generator-generate-email-alias --follow

# Step Function execution history
aws stepfunctions list-executions \
  --state-machine-arn $(cd infra && terraform output -raw step_function_arn)

# Get execution details
aws stepfunctions describe-execution \
  --execution-arn <execution-arn>
```

### Common Issues & Solutions

**Issue**: `Error: Error acquiring the state lock`
- **Solution**: Another Terraform process is running. Wait or force unlock: `terraform force-unlock <lock-id>`

**Issue**: Lambda package too large
- **Solution**: Check `node_modules` size. Consider using Lambda Layers for dependencies

**Issue**: API Gateway returns 403 Forbidden
- **Solution**: Check `x-api-key` header is correct. Get fresh key: `terraform output -raw api_key`

**Issue**: Step Function fails at ExtractEmail
- **Solution**: Alias response structure changed. Check `$.parsedAlias.body.alias.data.email` path

**Issue**: Auchan API returns authentication error
- **Solution**: Verify `AUCHAN_API_KEY` is current and header name is `X-Gravitee-Api-Key`

## Monitoring & Operations

### CloudWatch Metrics
- **Lambda**: Invocations, Errors, Duration, Throttles
- **Step Functions**: ExecutionsStarted, ExecutionsSucceeded, ExecutionsFailed
- **API Gateway**: Count, Latency, 4XXError, 5XXError

### Scheduled Execution
- **Trigger**: EventBridge rule `voucher-generator-daily-trigger`
- **Schedule**: `cron(0 10 * * ? *)` (10:00 UTC daily)
- **Target**: Step Function state machine
- **Input**: `{"source": "scheduled-daily", "triggeredAt": "$.time"}`

**Monitor scheduled executions**:
```bash
# Check EventBridge rule status
aws events describe-rule --name voucher-generator-daily-trigger

# View recent Step Function executions
aws stepfunctions list-executions \
  --state-machine-arn $(cd infra && terraform output -raw step_function_arn) \
  --max-results 10
```

### Cost Optimization
- Lambda: Pay per invocation + duration (GB-seconds)
- Step Functions: Pay per state transition
- API Gateway: Pay per request
- CloudWatch Logs: 7-day retention configured (low cost)
- Current scale: ~30 executions/month = minimal cost

## AI Assistant Guidelines

### When Making Changes

1. **Always read before writing**: Use Read tool before any Edit/Write operations
2. **Preserve structure**: Maintain feature-based organization pattern
3. **Update both code & infrastructure**: Lambda changes require Terraform handler updates
4. **Test incrementally**: Deploy and test after each significant change
5. **Check logs**: Always verify CloudWatch logs after deployment

### Common Tasks

**Add environment variable to Lambda**:
1. Update `infra/main.tf` → `aws_lambda_function.{name}.environment.variables`
2. Add Terraform variable if sensitive (`variable "NEW_VAR"`)
3. Update this CLAUDE.md in "Environment Variables" section
4. Deploy: `npm run deploy`

**Modify Lambda timeout/memory**:
- Edit `infra/main.tf` → `timeout` and `memory_size` attributes
- Typical ranges: timeout 30-900s, memory 128-10240 MB

**Change daily schedule**:
- Edit `infra/main.tf:539` → `schedule_expression`
- Format: `cron(minute hour day month weekday year)` in UTC
- Example: `cron(0 14 * * ? *)` = 2:00 PM UTC daily

**Update Node.js runtime**:
- Edit `infra/main.tf` → `runtime = "nodejs20.x"` (when available)
- Test locally first: update `.nvmrc` and `package.json engines`

### Code Quality Standards

**TypeScript**:
- Strict mode enabled (`tsconfig.json:9`)
- Always type function parameters and returns
- Use `interface` for data structures
- Avoid `any` except for error objects

**Error Handling**:
- Lambda: Return proper status codes (200, 400, 500)
- Step Functions: Use try/catch, let error handler catch
- Always log errors with context: `console.error('Context:', error)`
- Include request IDs in responses

**Logging**:
- Log all incoming events: `console.log("Event:", JSON.stringify(event, null, 2))`
- Log API requests/responses for debugging
- Use structured logging (JSON) when possible
- Mask sensitive data (API keys, emails in production)

**AWS Best Practices**:
- Use least privilege IAM roles
- Enable CloudWatch logging for all services
- Set appropriate Lambda timeout/memory
- Use environment variables for configuration
- Tag resources consistently (consider adding tags)

### Git Workflow

**Branches**:
- Work on feature branches: `claude/feature-name-{session-id}`
- Never push directly to main without permission
- Keep commits focused and descriptive

**Commit Messages**:
```
Add feature: Brief description

- Detailed point 1
- Detailed point 2

Why: Explanation of why this change was needed
```

**Before Committing**:
1. Run `npm run build` to ensure TypeScript compiles
2. Check no sensitive data in code: `git diff`
3. Verify `.gitignore` excludes `terraform.tfvars`, `.env`, `dist/`, `lambda-deployment.zip`

## Project History

### Recent Changes (from git log)
- `4b1134b`: Add EventBridge integration for daily Step Function execution
- `ce6e92b`: Git ignore updates
- `06f49bb`: Add Auchan newsletter subscription functionality and Terraform config
- `486ef59`: Rename from "PDF Compressor" to "Voucher Generator"
- `57b1368`: Update Lambda handlers and deployment scripts
- `925f791`: Initial Lambda functions with API Gateway
- `c9bda02`: Initial project structure with TypeScript, ESLint, Terraform

### Evolution
The project started as "PDF Compressor" and was repurposed for voucher generation. Some Terraform outputs and comments may still reference the original name (see Polish comments in `infra/main.tf`).

## Useful Terraform Outputs

After deployment, get important values:
```bash
cd infra

# API Gateway URL
terraform output api_gateway_url

# API Key (sensitive)
terraform output -raw api_key

# Step Function ARN
terraform output step_function_arn

# Lambda function names
terraform output generate_email_alias_function_name
terraform output subscribe_auchan_newsletter_function_name

# Usage plan ID
terraform output usage_plan_id

# Example curl commands (with API key)
terraform output curl_example_generate_alias
terraform output curl_example_voucher_workflow

# CloudWatch log groups
terraform output cloudwatch_log_group
terraform output step_function_log_group

# Daily schedule info
terraform output daily_schedule
```

## External Dependencies

### APIs
- **Addy.io** (app.addy.io): Email alias management service
  - Docs: https://addy.io/api/
  - Authentication: Bearer token
  - Rate limits: Check your plan

- **Auchan**: Newsletter subscription (private API)
  - Gateway: Gravitee API Gateway
  - Authentication: X-Gravitee-Api-Key header

### AWS Service Limits
- Lambda concurrent executions: 1000 (default)
- API Gateway throttle: 10,000 requests/second (default)
- Step Functions execution history: 25,000 entries
- CloudWatch log retention: Configured to 7 days

## Additional Resources

### AWS Documentation
- [Lambda with TypeScript](https://docs.aws.amazon.com/lambda/latest/dg/lambda-typescript.html)
- [Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html)
- [API Gateway with Lambda](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-create-api-as-simple-proxy-for-lambda.html)
- [EventBridge Scheduler](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-create-rule-schedule.html)

### Terraform
- [AWS Provider Docs](https://registry.terraform.io/providers/hashicorp/aws/latest/docs)
- [Lambda Function Resource](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function)
- [Step Functions State Machine](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/sfn_state_machine)

## Future Improvements

Consider these enhancements:
- [ ] Add unit tests (Jest) for Lambda handlers
- [ ] Add integration tests for Step Functions workflow
- [ ] Implement DynamoDB for tracking generated aliases
- [ ] Add SNS notifications for workflow failures
- [ ] Create CloudFormation/CDK alternative to Terraform
- [ ] Add local development with SAM/LocalStack
- [ ] Implement CI/CD pipeline (GitHub Actions)
- [ ] Add X-Ray tracing for distributed tracing
- [ ] Create CloudWatch Dashboard for monitoring
- [ ] Add API Gateway request validation
- [ ] Implement rate limiting per API key
- [ ] Add README.md for end users
- [ ] Version the Lambda deployment package
- [ ] Add tags to all AWS resources for cost tracking
- [ ] Implement secrets rotation with AWS Secrets Manager
- [ ] Add Terraform remote state (S3 + DynamoDB locking)

---

**Last Updated**: 2025-11-13
**Repository**: https://github.com/sochacki111/voucher-generator
**Maintainer**: AI Assistant (Claude)
