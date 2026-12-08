#!/bin/bash

# Define the MongoDB database name
DATABASE_NAME="auth_demo"

# Run the mongo shell command to create the database
#mongo --eval "db.getSiblingDB('$DATABASE_NAME')"

# Define the directory containing the JSON files to import
JSON_DIR="/collections"

# Drop all collections in the database before importing new data
#echo "Dropping all collections in the database: $DATABASE_NAME"
#mongo "$DATABASE_NAME" --eval 'db.getCollectionNames().forEach(function(c) { db[c].drop(); })'


# Loop through each JSON file in the directory and import it into the database
for file in "$JSON_DIR"/*.json; do
    filename=$(basename -- "$file")
    collection="${filename%.*}"  # Get collection name from filename without extension

    # Use mongoimport to import the JSON file into the specified collection
    mongoimport --db "$DATABASE_NAME" --collection "$collection" --file "$file" --jsonArray
done