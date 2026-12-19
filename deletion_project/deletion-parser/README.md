## How to run

In ./deletion-parser, run:

```
python parser.py <name of manifest file>
```

You should get:
* data-items.txt: A txt file of jsons, containing all owership annotated items in the manifest file
* quarantine.txt: A text file of all potentially problematic lines in the manifest.

## Data-items.txt
Contains the fields:
* dataItem: The data-item that the object corresponds to.
* dataSubject: 0 or 1, denotes if the object is a data subject.
* mapping: A list of two items ["table", "field name"], maps the data-item to the actual field in the database
* onDelete: "delete" which deletes the entire entry, "anonymize" which deletes the field that dataItem is mapped to.