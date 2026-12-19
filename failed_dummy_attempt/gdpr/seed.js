const rk = db.getSiblingDB('rulekeeper_db');
rk.principals.deleteMany({});
rk.entities.deleteMany({});
rk.consents.deleteMany({});

rk.principals.insertMany([
  { principal: 'alice@example.com', role: 'customer', entity: 'alice@example.com' },
  { principal: 'bob@example.com', role: 'customer', entity: 'bob@example.com' },
  { principal: 'sam', role: 'staff', entity: 'tinyshop' },
]);

rk.entities.insertMany([
  { entity: 'alice@example.com', roles: ['Data Subject'] },
  { entity: 'bob@example.com', roles: ['Data Subject'] },
  { entity: 'tinyshop', roles: ['Data Controller'] },
]);

// Alice agreed to both purposes. Bob agreed to order fulfilment only.
rk.consents.insertMany([
  { dataSubject: 'alice@example.com', purposes: ['order fulfilment', 'marketing'] },
  { dataSubject: 'bob@example.com', purposes: ['order fulfilment'] },
]);