const express = require('express')
const mongoose = require('mongoose')

const Order = mongoose.model('orders')
const Newsletter = mongoose.model('newsletters')
const Product = mongoose.model('products')

const router = express.Router()

router.get('/products', function(req, res){
    Product.find({}, function(err, products){
        if (err) {res.sendStatus(500); return;}
        res.json(products);
    });
});

router.post('/orders', function(req,res){
    Order.create({customer_name: req.body.name, 
                customer_email: req.body.email,
                address: req.body.address,
                product: req.body.product}, function(err, order){
        if (err) {res.sendStatus(400); return}
        res.json(order);
    });
});

router.get('/orders/:id', function(req,res){
    Order.findById(req.params.id, function(err, order){
        if (err || !order){res.sendStatus(404); return;}
        res.json(order);
    });
});

router.post('/newsletter', function(req, res){
    Newsletter.create({email: req.body.email}, function(err,newsletter){
        if (err) {res.sendStatus(400); return}
        res.json(newsletter);
    });
});

router.get('/marketing/export', function(req, res){
    Order.find({}, 'customer_email', function(err, orders){
        if (err){res.sendStatus(500); return;}
        res.json(orders);
    });
});

module.exports = router;