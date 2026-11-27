import base64
import json
import uuid
import requests
import urllib.parse

users = []


def generate_users():
    global users
    with open("mongodb_setup/collections/users.json", "r") as f:
        data = f.read()
        users_json = json.loads(data)
    with open("mongodb_setup/collections/consents.json", "r") as f:
        data = f.read()
        consents = json.loads(data)
    for user in users_json:
        for consent in consents:
            if consent["dataSubject"] == user["username"]:
                users.append(
                    User(
                        username=user["username"],
                        password=user["password"],
                        consents=consent["purposes"],
                        interests=user["interests"],
                        email=user["email"],
                    )
                )


class User:
    def __init__(self, username, password, consents, interests, email):
        self.username = username
        self.password = password
        self.consents = consents
        self.interests = interests
        self.email = email
        self.session = requests.Session()
        self.uuid = ""
        self.cookie = self.generate_cookie()
        self.session.cookies.update(self.cookie)

        self.login()

    def give_consents(self):
        self.uuid = str(uuid.uuid4())
        if len(self.consents) == 0:
            return
        # Define the cookie
        purposes = []
        for consent in self.consents:
            encoded_cookie = base64.b64encode(
                json.dumps({"purpose": purposes, "entity": self.username}).encode()
            ).decode()
            cookie = {"rulekeeper": encoded_cookie}
            response = requests.post(
                "https://localhost:3031/consent/set-consent?purpose="
                + urllib.parse.quote(consent),
                verify=False,
                cookies=cookie,
            )
            purposes.append(consent)

            assert response.status_code == 200

    def generate_cookie(
        self,
    ):
        self.uuid = str(uuid.uuid4())
        encoded_cookie = base64.b64encode(
            json.dumps(
                {"purpose": self.consents, "entity": self.username, "uuid": self.uuid}
            ).encode()
        ).decode()

        # Define the cookie
        return {"rulekeeper": encoded_cookie}

    def register(self):
        response = self.session.post(
            "http://localhost:3000/register",
            json={
                "username": self.username,
                "password": self.password,
                "interests": self.interests,
                "email": self.email,
                "consents": self.consents,
            },
        )
        print(response.content)
        assert response.status_code == 200

    # post /consent/set-consent?purpose=

    def login(self):
        self.session.cookies = requests.cookies.RequestsCookieJar()
        response = self.session.post(
            "http://localhost:3000/login",
            json={
                "username": self.username,
                "password": self.password,
                "uuid": self.uuid,
            },
        )

        print(response.status_code)
        assert response.status_code == 200


def login_as_advertiser(username, password):
    response = requests.post(
        "http://localhost:3000/login",
        json={
            "username": username,
            "password": password,
        },
    )
    assert response.status_code == 200
    return response.cookies


def test_user_view_blog():
    for user in users:
        response = user.session.get(
            f"http://localhost:3000/blog-posts",
            json={"username": user.username},
        )
        if not "view blog" in user.consents:
            assert response.content == b"Access Denied: Data Transfer not allowed."
            assert response.status_code == 404
        else:
            assert response.status_code == 200
            assert b"posts_by_interests" in response.content


def test_user_view_interests():
    for user in users:
        username = user.username
        response = user.session.get(
            f"http://localhost:3000/interests",
            json={"username": username},
        )
        if not "view interests" in user.consents:
            assert response.content == b"Access Denied: Data Transfer not allowed."
            assert response.status_code == 404
        else:
            assert response.status_code == 200
            assert all(interest in response.text for interest in user.interests)


def test_user_send_news_mails_to_all_users_wrong_role():
    for user in users:
        init_user = user
        break
    for user in users:
        response = init_user.session.post(
            f"http://localhost:3000/send-news-mails/{user.username}",
        )
        assert response.content == b"Access Denied: Operation not allowed"
        assert response.status_code == 404


def test_data_minimization():
    for user in users:
        response = user.session.get(
            f"http://localhost:3000/test-maximum-data",
            json={"username": user.username},
        )
        assert response.content == b"Access Denied: Data Transfer not allowed."
        assert response.status_code == 404


def test_purpose_limitation():
    for user in users:
        response = user.session.get(
            f"http://localhost:3000/test-purpose-limitation",
            json={"username": user.username},
        )
        assert response.content == b"Access Denied: Data Transfer not allowed."
        assert response.status_code == 404


def test_advertiser_send_news_mails_to_all_users():
    username = "google"
    password = "google"
    cookies = login_as_advertiser(username, password)
    response = requests.post(f"http://localhost:3000/send-news-mails", cookies=cookies)
    if all("marketing" in user.consents for user in users):
        assert response.status_code == 200
        assert all(
            user.username in response.text and user.email in response.text
            for user in users
        )
    else:
        assert response.content == b"Access Denied: Data Transfer not allowed."
        assert response.status_code == 404


if __name__ == "__main__":
    # Run the tests
    print("Generating users")
    generate_users()
    print(
        "Testing if only users which gave consent can view the blog posts and their interests"
    )
    test_user_view_blog()
    test_user_view_interests()
    print("[+] Success")
    print("Testing access control")
    test_user_send_news_mails_to_all_users_wrong_role()
    print("[+] Success")
    print(
        "Sending news mails to all users, should only be allowed if all users consented to marketing"
    )
    test_advertiser_send_news_mails_to_all_users()
    print("[+] Success")
    print("Testing that function which processes more data than allowed is blocked")
    test_data_minimization()
    print("[+] Success")
    print("Testing that function which processes data for a wrong purpose is blocked")
    test_purpose_limitation()
    print("[+] Success")
