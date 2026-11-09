const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
    customer_name: String,
    customer_email: String,
    customer_address: String,
    customer_product: String,
});

module.exports = mongoose.model('orders', orderSchema)