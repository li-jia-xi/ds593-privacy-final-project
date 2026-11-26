#!/bin/bash

# Configuration
NUM_RUNS=3  # Number of times to run Locust
USERS_LIST=(50 100 500)  # List of concurrent users for each run
RUNTIME="1m"  # Runtime for Locust
SPAWN_RATE=10  # Spawning rate
LOCUST_FILE="locustfile.py"  # Path to your Locust file
LOG_FILE="locust_runs.log"  # Log file to append output
LOG_FOLDER="./artifact_eval_logs"

# Check if required arguments are provided
if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <locustfile> <consent scenario/no framework>"
  exit 1
fi

LOCUST_FILE=$1  # Path to the Locust file
SCENARIO=$2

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



# Main loop
for ((i=0; i<NUM_RUNS; i++)); do
  USERS=${USERS_LIST[i]}

  CSV_FILE="rulekeeper"
  # Add _setup if the filename includes "_setup"
  if [[ "$LOCUST_FILE" == *"_setup"* ]]; then
      CSV_FILE+="_setup"
      USERS=1
  fi

  CSV_FILE+="_${USERS}_${RUNTIME}_${SCENARIO}"


  echo "Run $((i+1))/$NUM_RUNS with ${USERS} users"

  # Generate test data
  generate_test_data $USERS $SCENARIO

  # Rebuild Docker Compose stack
  rebuild_docker_compose

  # Wait for the stack to be ready if necessary
  sleep 45

  # Run Locust
  echo "Starting Locust run $((i+1))..." >> "$LOG_FOLDER/locust.log" 2>&1
  locust -f $LOCUST_FILE --headless -u $USERS -r $SPAWN_RATE -t $RUNTIME --csv=./locust_eval/$CSV_FILE --csv-full-history >> "$LOG_FOLDER/locust.log" 2>&1
  echo "Locust run $((i+1)) completed." >> "$LOG_FOLDER/locust.log" 2>&1

  # Optionally, add a delay between runs
  sleep 10

    # If _setup in filename, exit loop after one run because we only measure setup with a single user
  if [[ "$LOCUST_FILE" == *"_setup"* ]]; then
    break
  fi
done

echo "All runs completed."
