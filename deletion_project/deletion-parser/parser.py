from pathlib import Path
import json
import sys
import re

SCRIPT_DIR = Path(__file__).resolve().parent                
QUARANTINE_PATH = SCRIPT_DIR.parent / 'quarantine.txt'
DATA_ITEMS_PATH = SCRIPT_DIR.parent / 'data-items.txt'

#Rules:
# Before a data-subject / owned-by item is seen, all data-items must be mapped.

# For any data-subject / owned-by item:
#   data-item must exist
#   if on-delete does not exist, then it should be filled in as delete

def doDataItem(items, data_items):
    dataItem = items[1]
    if dataItem not in data_items.keys():
        data_items[dataItem] = {}
        data_items[dataItem]['dataItem'] = dataItem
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
        raise KeyError(f"doOwnedBy: Tried to modify {dataItem}, but not found in data_items")

    if itemOwner not in data_items.keys():
        raise KeyError(f'doOwnedBy: Tried to establish {itemOwner} as dataOwner, but not found in data_items')

    data_items[dataItem]['ownedBy'] = itemOwner
    data_items[dataItem]['onDelete'] = 'delete'

    return

def doOnDelete(items, data_items):
    dataItem = items[1]
    deletePolicy = items[2]

    if dataItem not in data_items.keys():
        raise KeyError(f'doOwnedBy: Tried to define {dataItem} deletion policy, but not found in data_items')

    data_items[dataItem]['onDelete'] = deletePolicy
        
    return

IMPORTANT_OPERATIONS = {"data-item": doDataItem,
                         "map-data": doMapData,
                         "data-subject": doDataSubject,
                         "owned-by": doOwnedBy,
                         "on-delete": doOnDelete}

IMPORTANT_LENGTHS = {"data-item": 2,
                     "map-data": 4,
                     "data-subject": 2,
                     "owned-by": 3,
                     "on-delete": 3}

#Throws error if incorrectness with line, returns list of items if line is valid.
def checkLine(line):

    #If the line is blank, skip it.
    if line == "\n":
        return []

    with open(QUARANTINE_PATH, "a", encoding='utf-8') as f:
        #Logic checks: 
        # There must be EXACTLY one "(" and ")".
        if line.count("(") != 1 or line.count(")") != 1:
            f.write(line)
            f.write("Must have exactly one pair of brackets")
            raise ValueError(f'{line}: must be exactly one pair of brackets')

        # "(" must come before ")". 
        open_index, close_index = line.index("("), line.index(")")
        if open_index > close_index:
            f.write(line)
            f.write("Open bracket is before closed bracket")
            raise ValueError(f'{line}: Open bracket is before closed bracket')

        #The pair of brackets must come with an operation.
        if not line[:open_index].strip():
            f.write(line)
            f.write("No operation")
            raise ValueError(f'No operation')   

        items = [item.strip() for item in re.split(r"[(),\n]", line) if item.strip()]

        # If the operation (items[0]) is not in IMPORTANT_OPERATIONS.keys(), write it to a quarantine file.
        if items[0] not in IMPORTANT_OPERATIONS.keys():
            f.write(line)
            f.write(f'{items[0]} not in IMPORTANT_OPERATIONS\n\n')
            return items

        # If the operation IS in IMPORTANT_OPERATIONS.keys(), it needs to satisfy length checks.
        if len(items) != IMPORTANT_LENGTHS[items[0]]:
            f.write(line)
            f.write(f'{items[0]}, length of arguments must be f{IMPORTANT_LENGTHS[items[0]]}')

    return items

def main():
    if len(sys.argv) != 2:
        print("incorrect number of arguments, expected 2.")
        exit(1)

    #Create the quarantine file and wipe it upon startup
    QUARANTINE_PATH.touch()
    open(QUARANTINE_PATH, 'w').close()

    data_items = {}
    with open(Path(sys.argv[1]), 'r') as f:
        for line in f:
            items = checkLine(line)

            if len(items) == 0 or items[0] not in IMPORTANT_OPERATIONS.keys():
                continue

            IMPORTANT_OPERATIONS[items[0]](items, data_items)

    DATA_ITEMS_PATH.touch()
    with open(DATA_ITEMS_PATH, 'w', encoding='utf-8') as f:
        for i in data_items.keys():
            if data_items[i]['dataSubject'] == 1 or 'ownedBy' in data_items[i]:
                json.dump(data_items[i], f)
                f.write('\n')

if __name__ == "__main__":
    main()