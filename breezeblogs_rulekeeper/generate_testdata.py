import json
import random
import itertools
import sys

# List of interests
interests = ["Travel"]
interests.sort()
consents = ["view interests", "view blog", "marketing"]
consents.sort()
user_count = 500
scenario = ""
# user count
if sys.argv[1]:
    user_count = int(sys.argv[1])

if len(sys.argv) > 2:
    if sys.argv[2]:
        scenario = str(sys.argv[2])

# Function to generate a random user


def generate_users():
    global user_count, interests, consents, scenario
    users_to_save, consents_to_save, principals_to_save, entities_to_save = (
        [],
        [],
        [],
        [],
    )
    for i in range(user_count):
        user_interests = interests.copy()
        user_consent = consents.copy()
        if scenario == "no_consent":
            user_consent = []
        if scenario == "half_consent":
            if i % 2 == 0:
                user_consent = []
        if scenario == "full_consent" or scenario == "without_framework":
            pass
        username = f"user_{i}"
        # Generate a random password (for demonstration purposes, let's just use "password" as a placeholder)
        password = "password"
        # Generate a random email address
        email = username + "@test.com"
        # Create the user dictionary
        users_to_save.append(
            {
                "interests": user_interests,
                "username": username,
                "password": password,
                "email": email,
            }
        )
        consents_to_save.append(
            {
                "dataSubject": username,
                "purposes": user_consent,
            }
        )
        principals_to_save.append(
            {
                "entity": username,
                "principal": username,
                "role": "User",
            }
        )
        entities_to_save.append(
            {
                "entity": username,
                "roles": ["Data Subject"],
            }
        )
    """
    Generate users
        for i in range(1, 4):
        for tuple in itertools.combinations(consents, i):
            if len(tuple) == 1:
                user_consent = [tuple[0]]
            else:
                user_consent = list(tuple)
            # Generate a random interests list for the user
            num_interests = random.randint(1, len(interests))
            user_interests = random.sample(interests, num_interests)
            user_interests.sort()

            username = "user_" + "_".join(
                consent.replace(" ", "") for consent in user_consent
            )
            # Generate a random password (for demonstration purposes, let's just use "password" as a placeholder)
            password = "password"
            # Generate a random email address
            email = username + "@example.com"

            # Create the user dictionary
            users_to_save.append(
                {
                    "interests": user_interests,
                    "username": username,
                    "password": password,
                    "email": email,
                }
            )
            consents_to_save.append(
                {
                    "dataSubject": username,
                    "purposes": user_consent,
                }
            )
            principals_to_save.append(
                {
                    "entity": username,
                    "principal": username,
                    "role": "User",
                }
            )
            entities_to_save.append(
                {
                    "entity": username,
                    "roles": ["Data Subject"],
                }
            )
            user_count += 1
    """
    return users_to_save, consents_to_save, principals_to_save, entities_to_save


def generate_advertisers():
    return [
        {
            "username": "google",
            "password": "google",
        }
    ]


def generate_blogposts():
    blogposts_to_save = []
    global interests, user_count
    post_index = 0
    for interest in interests:
        for _ in range(10):
            interest = random.choice(interests)
            content = "A" * 10240
            # Author must be an existing username (= RuleKeeper entity), since
            # "blogposts author" is the data-subject column in privacy_policy.json
            author = f"user_{post_index % user_count}"
            post_index += 1
            blogposts_to_save.append(
                {
                    "interest": interest,
                    "content": content,
                    "author": author,
                }
            )
    return blogposts_to_save


advertisers_to_save = []

# Generate a list of random users
users_to_save, consents_to_save, principals_to_save, entities_to_save = generate_users()


principals_to_save.append(
    {
        "entity": "Advertisers",
        "principal": "google",
        "role": "Advertiser",
    }
)

entities_to_save.append(
    {
        "entity": "Advertisers",
        "roles": ["Data Processor", "Data Controller"],
    }
)
advertisers_to_save = generate_advertisers()

blogposts_to_save = generate_blogposts()


# Convert the list of users to JSON
json_data = json.dumps(users_to_save, indent=2)
with open("./mongodb_setup/collections/users.json", "w") as f:
    f.write(json_data)

json_data = json.dumps(advertisers_to_save, indent=2)
with open("./mongodb_setup/collections/advertisers.json", "w") as f:
    f.write(json_data)

json_data = json.dumps(blogposts_to_save, indent=2)
with open("./mongodb_setup/collections/blogposts.json", "w") as f:
    f.write(json_data)

if not scenario == "without_framework":
    json_data = json.dumps(consents_to_save, indent=2)
    with open("./mongodb_setup/collections/consents.json", "w") as f:
        f.write(json_data)

    json_data = json.dumps(principals_to_save, indent=2)
    with open("./mongodb_setup/collections/principals.json", "w") as f:
        f.write(json_data)

    json_data = json.dumps(entities_to_save, indent=2)
    with open("./mongodb_setup/collections/entities.json", "w") as f:
        f.write(json_data)
