const express = require('express');
const mongoose = require('mongoose');
const cookie_parser = require('cookie-parser');
const dotenv = require('dotenv');
dotenv.config({path: '.env'});

const rulekeeper = require('../rulekeeper/RuleKeeper Middleware');
const { sessionManagement } = require('../rulekeeper/RuleKeeper Middleware/api')

const app = express();


rulekeeper.init(mongoose);

const Newsletter = require('./models/newsletter.js');
const Order = require('./models/order.js');
const product = require('./models/product.js');

app.use(cookie_parser());
app.use(express.json());

function auth(req, res, next){
    const header = req.get('x-demo-user');
    if(header){
        req.user = header
    };
    if (username) sessionManagement.initSession(res, username);

    next();
}

app.use(auth);

//Where the Rulekeeper goes

rulekeeper.addContext(app);   

const router = require('./routes');
app.use('/', router)


mongoose.connect(process.env.DATABASE);
module.exports = app;