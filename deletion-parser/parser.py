from pathlib import Path
import json
import sys
import re

#Rules:
# Before a data-subject / owned-by item is seen, all data-items must be mapped.

# For any data-subject / owned-by item:
#   data-item must exist
#   if on-delete does not exist, then it should be filled in as delete

def doDataItem(items, data_items):
    dataItem = items[1]
    if dataItem not in data_items.keys():
        data_items[dataItem] = {}
        data_items[dataItem]['dataSubject'] = 0

    return
    

def doMapData(items, data_items):
    dataItem = items[1]
    mapping = items[2:]

    try:
        data_items[dataItem]['mapping'] = mapping
    except:
        raise KeyError(f"Tried to map to {dataItem}, but {dataItem} doesn't yet exist")
    
    return

def doDataSubject(items, data_items):
    dataItem = items[1]

    if dataItem not in data_items.keys():
        raise KeyError(f"Tried to modify {dataItem}, but {dataItem} doesn't yet exist")

    data_items[dataItem]['dataSubject'] = 1
    return

def doOwnedBy(items, data_items):
    dataItem = items[1]
    itemOwner = items[2]

    if dataItem not in data_items.keys():
        raise KeyError(f"doOwnedBy: Tried to modify {dataItem}, but doesn't yet exist")
    


    return

def doOnDelete(items, data_items):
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

            if len(items) == 0 or items[0] not in important_operations.keys():
                continue

            important_operations[items[0]](items, data_items)

    print(data_items)

if __name__ == "__main__":
    main()