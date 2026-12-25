// DynamoDB: one table holds users, sessions, trips, members, requests, expenses.
//
//   PK                  SK                    what
//   USER#<phone>        PROFILE               { phone, name, passwordHash, upiId, createdAt }
//   SESSION#<hash>      SESSION               { phone, expiresAt }   (TTL deletes old ones)
//   TRIP#<code>         META                  { code, name, ownerPhone, createdAt }
//   TRIP#<code>         MEMBER#<phone>        { phone, name, status, requestedAt, decidedAt }
//                                              GSI1: USER#<phone> / TRIP#<code>  ("my trips")
//   TRIP#<code>         EXP#<id>              an expense
//   TRIP#<code>         PAY#<id>              a settle-up payment
//   REQUESTS            REQ#<id>              a request to create a trip
//
// One query on TRIP#<code> returns the trip, its members, expenses and payments.

import {
  DynamoDBClient,
  CreateTableCommand,
  DescribeTableCommand,
  UpdateTimeToLiveCommand,
  ResourceNotFoundException,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';

const { AWS_REGION, DYNAMODB_ENDPOINT } = process.env;
export const TABLE = process.env.DYNAMODB_TABLE || 'tripshare';

const client = new DynamoDBClient({
  region: AWS_REGION,
  ...(DYNAMODB_ENDPOINT ? { endpoint: DYNAMODB_ENDPOINT } : {}),
});
export const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

export const isConditionFailed = (err) => err?.name === 'ConditionalCheckFailedException';

export async function get(PK, SK) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK, SK } }));
  return res.Item ?? null;
}

/** onlyIfMissing: fails with ConditionalCheckFailedException if the item exists. */
export async function put(item, { onlyIfMissing = false } = {}) {
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: item,
      ...(onlyIfMissing ? { ConditionExpression: 'attribute_not_exists(PK)' } : {}),
    }),
  );
}

/** Set some attributes on an existing item. Resolves with the updated item, or null if it doesn't exist. */
export async function update(PK, SK, changes, { condition, values = {} } = {}) {
  const entries = Object.entries(changes).filter(([, v]) => v !== undefined);
  const names = {};
  const vals = { ...values };
  const sets = entries.map(([k, v], i) => {
    names[`#k${i}`] = k;
    vals[`:v${i}`] = v;
    return `#k${i} = :v${i}`;
  });
  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK, SK },
        UpdateExpression: `SET ${sets.join(', ')}`,
        ConditionExpression: ['attribute_exists(PK)', condition].filter(Boolean).join(' AND '),
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: vals,
        ReturnValues: 'ALL_NEW',
      }),
    );
    return res.Attributes;
  } catch (err) {
    if (isConditionFailed(err)) return null;
    throw err;
  }
}

export async function remove(PK, SK) {
  await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK, SK } }));
}

/** All items under a partition key (optionally only sort keys starting with a prefix). */
export async function query(PK, skPrefix, { index } = {}) {
  const items = [];
  const pk = index ? 'GSI1PK' : 'PK';
  const sk = index ? 'GSI1SK' : 'SK';
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        ...(index ? { IndexName: index } : {}),
        KeyConditionExpression: skPrefix ? `#pk = :pk AND begins_with(#sk, :sk)` : `#pk = :pk`,
        ExpressionAttributeNames: { '#pk': pk, ...(skPrefix ? { '#sk': sk } : {}) },
        ExpressionAttributeValues: { ':pk': PK, ...(skPrefix ? { ':sk': skPrefix } : {}) },
        ExclusiveStartKey,
      }),
    );
    items.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

// ---------------------------------------------------------------------------
// Create the table on first start (needs dynamodb:CreateTable on this table).
// Provisioned at 10 + 5 capacity units: inside DynamoDB's always-free 25.
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function ensureTable() {
  try {
    const { Table } = await client.send(new DescribeTableCommand({ TableName: TABLE }));
    if (Table.TableStatus === 'ACTIVE') return 'exists';
  } catch (err) {
    if (!(err instanceof ResourceNotFoundException || err.name === 'ResourceNotFoundException')) throw err;
    console.log(`Creating DynamoDB table "${TABLE}"…`);
    await client.send(
      new CreateTableCommand({
        TableName: TABLE,
        AttributeDefinitions: [
          { AttributeName: 'PK', AttributeType: 'S' },
          { AttributeName: 'SK', AttributeType: 'S' },
          { AttributeName: 'GSI1PK', AttributeType: 'S' },
          { AttributeName: 'GSI1SK', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'PK', KeyType: 'HASH' },
          { AttributeName: 'SK', KeyType: 'RANGE' },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'GSI1',
            KeySchema: [
              { AttributeName: 'GSI1PK', KeyType: 'HASH' },
              { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
            ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
          },
        ],
        BillingMode: 'PROVISIONED',
        ProvisionedThroughput: { ReadCapacityUnits: 10, WriteCapacityUnits: 10 },
      }),
    );
  }
  for (let i = 0; i < 60; i++) {
    const { Table } = await client.send(new DescribeTableCommand({ TableName: TABLE }));
    if (Table.TableStatus === 'ACTIVE') break;
    await sleep(1000);
  }
  // Old login sessions delete themselves.
  try {
    await client.send(
      new UpdateTimeToLiveCommand({
        TableName: TABLE,
        TimeToLiveSpecification: { Enabled: true, AttributeName: 'expiresAt' },
      }),
    );
  } catch {
    /* already on, or not supported locally */
  }
  return 'created';
}
