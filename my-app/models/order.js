const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
    customer_name: String,
    customer_email: String,
    address: String,
    product: String,
});

module.exports = mongoose.model('orders', orderSchema);