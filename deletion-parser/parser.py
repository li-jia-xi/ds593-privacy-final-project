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
    Path('quarantine.txt').touch()
    errors = []

    #If the line is blank, skip it.
    if line == "\n":
        return []

    with open(Path('quarantine.txt'), "w", encoding='utf-8') as f:
        #Logic checks: 
        # There must be ONLY one "(" and ")".
        if line.count("(") != 1 or line.count(")") != 1:
            errors.append('There must be exactly one open bracket and closed bracket')

        # "(" must come before ")". 
        open_index, close_index = line.index("("), line.index(")")
        if open_index > close_index:
            errors.append('Open bracket is before closed bracket: {line}')

        #The pair of brackets must come with an operation.
        if not line[:open_index].strip():
            errors.append('No operation')

        if errors:
            f.write(line)
            f.write(errors)     
            raise ValueError('Failed to parse line, check quarantine.txt for details')   

        items = [item.strip() for item in re.split(r"[(),\n]", line) if item.strip()]

        # If the operation (items[0]) is not in IMPORTANT_OPERATIONS.keys(), write it to a quarantine file.
        if items[0] not in IMPORTANT_OPERATIONS.keys():
            f.write(line)
            #print(f'{items[0]} not in IMPORTANT_OPERATIONS, check quarantine for more details.')
            return items

        # If the operation IS in IMPORTANT_OPERATIONS.keys(), it needs to satisfy length checks.
        if len(items) != IMPORTANT_LENGTHS[items[0]]:
            f.write(line)
            f.write(f'{items[0]}, length of arguments must be f{IMPORTANT_LENGTHS[items[0]]}')

    return items

def main():
    data_items = {}
    with open(Path(sys.argv[1]), 'r') as f:
        for line in f:
            items = checkLine(line)

            if len(items) == 0 or items[0] not in IMPORTANT_OPERATIONS.keys():
                continue

            IMPORTANT_OPERATIONS[items[0]](items, data_items)

    Path('data-items.txt').touch()
    with open(Path('data-items.txt'), 'w', encoding='utf-8') as f:
        for i in data_items.keys():
            if data_items[i]['dataSubject'] == 1 or 'ownedBy' in data_items[i]:
                json.dump(data_items[i], f)
                f.write('\n')

if __name__ == "__main__":
    main()