from pathlib import Path
import json
import sys
import re

#Rules:
# Before a data-subject / owned-by item is seen, all data-items must be mapped.

# For any data-subject / owned-by item:
#   data-item must exist
#   if on-delete does not exist, then it should be filled in as delete

def doDataItem():
    print('hi')
    return

def doMapData():
    return

def doDataSubject():
    return

def doOwnedBy():
    return

def doOnDelete():
    return

def perform_operation(items, data_items):
    operation = items[0]

    return

important_operations = {"data-item": doDataItem,
                         "map-data": doMapData,
                         "data-subject": doDataSubject,
                         "owned-by": doOwnedBy,
                         "on-delete": doOnDelete}

def main():
    data_items = {}

    with open(Path(sys.argv[1]), 'r') as f:
        for line in f:
            items = [item.strip() for item in re.split(r"[(),\n]", line) if item.strip()]

            if len(items) == 0 or items[0] not in important_operations:
                continue

            perform_operation(items, data_items)

if __name__ == "__main__":
    main()