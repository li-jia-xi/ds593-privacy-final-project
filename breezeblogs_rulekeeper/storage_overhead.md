# Storage Overhead Comparison

(one advertiser, 10 blogposts)

## Data Size Comparison

| Users | Data Size (With Framework) | Data Size (Without Framework) | Data Overhead | Data Overhead (%) |
| ----- | -------------------------- | ----------------------------- | ------------- | ----------------- |
| 50    | 121616                     | 109264                        | 12352         | 11.30%            |
| 100   | 140066                     | 115514                        | 24552         | 21.25%            |
| 500   | 290066                     | 166314                        | 123752        | 74.41%            |

## Calculation Explanation

- **Data Overhead**: Calculated as `Data Size (With Framework) - Data Size (Without Framework)`
- **Data Overhead (%)**: Calculated as `(Data Overhead / Data Size (Without Framework)) * 100`

## How to get size

    python3 generate_testdata.py $USERS

    mongosh -> db.stats() -> dataSize
