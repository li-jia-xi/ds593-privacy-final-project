#!/bin/bash

echo "Select the script you want to run:"
echo "1) Run GDPR tests"
echo "2) Run Overhead-Evaluation with Framework"
echo "3) Run Overhead-Evaluation without Framework"
echo "4) Run all"
read -p "Enter your choice (1-4): " choice

LOG_FOLDER="./artifact_eval_logs"
[ -f "$LOG_FOLDER/generate_test_data.log" ] && rm "$LOG_FOLDER/generate_test_data.log"
[ -f "$LOG_FOLDER/docker.log" ] && rm "$LOG_FOLDER/docker.log"
[ -f "$LOG_FOLDER/gdpr_tests.log" ] && rm "$LOG_FOLDER/gdpr_tests.log"

# Function to generate test data
generate_test_data() {
  local user_count=$1
  local scenario=$2
  echo "Generating test data for ${user_count} users..."
  python3 generate_testdata.py ${user_count} ${scenario} >> "$LOG_FOLDER/generate_test_data.log" 2>&1
  echo "Test data generated for ${user_count} users."
}

# Function to rebuild Docker Compose stack
rebuild_docker_compose() {
  echo "Rebuilding Docker Compose stack..."
  sudo docker compose down -v --remove-orphans  >> "$LOG_FOLDER/docker.log" 2>&1
  sudo docker compose up --build --force-recreate -d  >> "$LOG_FOLDER/docker.log" 2>&1
  echo "Docker Compose stack rebuilt."
}

rebuild_docker_compose_without_framework() {
  echo "Rebuilding Docker Compose stack without framework..."
  sudo docker compose down -v --remove-orphans  >> "$LOG_FOLDER/docker.log" 2>&1
  sudo docker compose up --build --force-recreate -d mongo_db breezeblogs  >> "$LOG_FOLDER/docker.log" 2>&1
  sleep 10
  echo "Docker Compose stack without framework rebuilt."
}

rebuild_mongodb_only() {
  echo "Rebuilding MongoDB..."
  sudo docker compose down -v --remove-orphans  >> "$LOG_FOLDER/docker.log" 2>&1
  sudo docker compose up --build --force-recreate -d mongo_db  >> "$LOG_FOLDER/docker.log" 2>&1
  sleep 10
  echo "MongoDB rebuilt."
}

gdpr_tests() {
  echo "Running GDPR tests..."
  generate_test_data 50
  rebuild_docker_compose
  sleep 45
  python3 gdpr_tests.py >> "$LOG_FOLDER/gdpr_tests.log" 2>&1
}

storage_overhead_evaluation_with_framework() {
    echo "Running storage overhead evaluation with framework"

  rm mongodb_setup/collections/*

  OUTPUT_FILE="./storage_eval/storage_overhead_rulekeeper.txt"
  [ -f "$OUTPUT_FILE" ] && rm "$OUTPUT_FILE"

  generate_test_data 50 full_consent
  rebuild_mongodb_only
  size=$(sudo docker run --network breezeblogs_rulekeeper_default --rm alpine/mongosh mongosh mongodb://mongodb-container:27017/auth_demo --quiet --eval "db.stats()" | grep dataSize | awk -F': ' '{gsub(/,/, "", $2); print $2}')
  echo "50  users: ${size}" >> "$OUTPUT_FILE"

  generate_test_data 100 full_consent
  rebuild_mongodb_only
  size=$(sudo docker run --network breezeblogs_rulekeeper_default --rm alpine/mongosh mongosh mongodb://mongodb-container:27017/auth_demo --quiet --eval "db.stats()" | grep dataSize | awk -F': ' '{gsub(/,/, "", $2); print $2}')
  echo "100 users: ${size}" >> "$OUTPUT_FILE"

  generate_test_data 500 full_consent
  rebuild_mongodb_only
  size=$(sudo docker run --network breezeblogs_rulekeeper_default --rm alpine/mongosh mongosh mongodb://mongodb-container:27017/auth_demo --quiet --eval "db.stats()" | grep dataSize | awk -F': ' '{gsub(/,/, "", $2); print $2}')
  echo "500 users: ${size}" >> "$OUTPUT_FILE"
}

runtime_overhead_evaluation_with_framework() {
  echo "Running Runtime-Evaluation for scenario no_consent"
  ./eval_script.sh locustfile.py no_consent
  echo "Running Runtime-Evaluation for scenario half_consent"
  ./eval_script.sh locustfile.py half_consent
  echo "Running Runtime-Evaluation for scenario full_consent"
  ./eval_script.sh locustfile.py full_consent

  echo "Running Setup-Evaluation"
  ./eval_script.sh locust_setup.py full_consent
}

overhead_evaluation_with_framework() {
    storage_overhead_evaluation_with_framework
    runtime_overhead_evaluation_with_framework
}

storage_overhead_evaluation_without_framework() {
  echo "Running storage overhead evaluation without framework"
  rm mongodb_setup/collections/*

  OUTPUT_FILE="./storage_eval/storage_overhead_without_framework.txt"
  [ -f "$OUTPUT_FILE" ] && rm "$OUTPUT_FILE"


  generate_test_data 50 without_framework
  rebuild_mongodb_only
  size=$(sudo docker run --network breezeblogs_rulekeeper_default --rm alpine/mongosh mongosh mongodb://mongodb-container:27017/auth_demo --quiet --eval "db.stats()" | grep dataSize | awk -F': ' '{gsub(/,/, "", $2); print $2}')
  echo "50  users: ${size}" >> "$OUTPUT_FILE"

  generate_test_data 100 without_framework
  rebuild_mongodb_only
  size=$(sudo docker run --network breezeblogs_rulekeeper_default --rm alpine/mongosh mongosh mongodb://mongodb-container:27017/auth_demo --quiet --eval "db.stats()" | grep dataSize | awk -F': ' '{gsub(/,/, "", $2); print $2}')
  echo "100 users: ${size}" >> "$OUTPUT_FILE"

  generate_test_data 500 without_framework
  rebuild_mongodb_only
  size=$(sudo docker run --network breezeblogs_rulekeeper_default --rm alpine/mongosh mongosh mongodb://mongodb-container:27017/auth_demo --quiet --eval "db.stats()" | grep dataSize | awk -F': ' '{gsub(/,/, "", $2); print $2}')
  echo "500 users: ${size}" >> "$OUTPUT_FILE"
}

runtime_overhead_evaluation_without_framework() {
  echo "Running Runtime-Evaluation without framework"
  ./eval_script.sh locust_without_rulekeeper.py without_framework
  echo "Running Setup-Evaluation without framework"
  ./eval_script.sh locust_setup_without_rulekeeper.py without_framework
}

overhead_evaluation_without_framework() {
    storage_overhead_evaluation_without_framework
    runtime_overhead_evaluation_without_framework
}

case "$choice" in
    1)
        gdpr_tests
        ;;
    2)
        overhead_evaluation_with_framework
        ;;

    3)
        overhead_evaluation_without_framework
        ;;
    4)
        gdpr_tests
        overhead_evaluation_with_framework
        overhead_evaluation_without_framework
        ;;
    *)
        echo "Invalid choice. Please enter 1, 2, 3 or 4."
        exit 1
        ;;
esac
