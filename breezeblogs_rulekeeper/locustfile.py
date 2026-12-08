import base64
import json
import sys
from time import sleep
import uuid
import gevent
import requests
from locust import HttpUser, task, events
import urllib
import traceback
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
USERS = []

print("Fetching users from db")

with open("mongodb_setup/collections/users.json", "r") as f:
    data = f.read()
    USERS = json.loads(data)
with open("mongodb_setup/collections/consents.json", "r") as f:
    data = f.read()
    consents = json.loads(data)
print("Done fetching users from db")


for user in USERS:
    for consent in consents:
        if user["username"] == consent["dataSubject"]:
            user["consents"] = consent["purposes"]
            break

all_users_gave_consent = True
if any("marketing" not in user["consents"] for user in USERS):
    all_users_gave_consent = False

print(f"Executing with {len(USERS)} users")


class User(HttpUser):
    host = "http://localhost:3000"
    first_start = True

    def on_start(self):
        if self.first_start:
            self.first_start = False
            if len(USERS) > 0:
                user = USERS.pop()
                self.username = user["username"]
                self.password = user["password"]
                self.consents = user["consents"]
                self.email = user["email"]
                self.interests = user["interests"]
                self.uuid = ""
                self.cookie = self.generate_cookie()

                print("Started user: ", self.username)
        else:
            self.login()

    def login_as_advertiser(self):
        response = requests.post(
            "http://localhost:3000/login",
            json={
                "username": "google",
                "password": "google",
            },
        )
        try:
            assert response.status_code == 200
        except AssertionError as e:
            traceback.print_exc()
        return response.cookies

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
            with self.client.post(
                "https://localhost:3031/consent/set-consent?purpose="
                + urllib.parse.quote(consent),
                verify=False,
                cookies=cookie,
                name="/consent/set-consent",
                catch_response=True,
            ) as response:
                try:
                    if response.status_code != 200:
                        response.failure(
                            "Statuscode != 200: " + str(response.status_code)
                        )
                    purposes.append(consent)

                except AssertionError as e:
                    traceback.print_exc()

    def register(self):
        with self.client.post(
            "http://localhost:3000/register",
            json={
                "username": self.username,
                "password": self.password,
                "interests": self.interests,
                "email": self.email,
                "consents": self.consents,
            },
            catch_response=True,
        ) as response:
            try:
                if response.status_code != 200:
                    response.failure("Statuscode != 200: " + str(response.status_code))

            except AssertionError as e:
                traceback.print_exc()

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

    def login(self):
        self.client.cookies = requests.cookies.RequestsCookieJar()
        with self.client.post(
            "http://localhost:3000/login",
            json={
                "username": self.username,
                "password": self.password,
                "uuid": self.uuid,
            },
            catch_response=True,
        ) as response:
            try:
                if response.status_code != 200:
                    response.failure("Statuscode != 200: " + str(response.status_code))

            except AssertionError as e:
                traceback.print_exc()

    def user_view_blog(self):
        with self.client.get(
            f"/blog-posts",
            json={"username": self.username},
            catch_response=True,
        ) as response:
            if "view blog" not in self.consents:
                try:
                    if response.status_code != 404:
                        response.failure(
                            "Statuscode != 404: " + str(response.status_code)
                        )
                    if response.content != b"Access Denied: Data Transfer not allowed.":
                        response.failure(
                            "Consent != "
                            + b"Access Denied: Data Transfer not allowed."
                            + ": "
                            + response.content
                        )

                except AssertionError as e:
                    traceback.print_exc()
                response.success()
                return
            else:
                try:
                    if response.status_code != 200:
                        response.failure(
                            "Statuscode != 200: " + str(response.status_code)
                        )
                    if b"posts_by_interests" not in response.content:
                        response.failure(
                            "Consent != "
                            + b"posts_by_interests"
                            + ": "
                            + response.content
                        )
                except AssertionError as e:
                    traceback.print_exc()
                response.success()
                return

    def user_view_interests(self):
        with self.client.get(
            f"/interests",
            json={"username": self.username},
            catch_response=True,
        ) as response:
            if "view interests" not in self.consents:
                try:
                    if response.status_code != 404:
                        response.failure(
                            "Statuscode != 404: " + str(response.status_code)
                        )
                    if response.content != b"Access Denied: Data Transfer not allowed.":
                        response.failure(
                            "Consent != "
                            + b"Access Denied: Data Transfer not allowed."
                            + ": "
                            + response.content
                        )
                except AssertionError as e:
                    traceback.print_exc()
                response.success()
            else:
                try:
                    if response.status_code != 200:
                        response.failure(
                            "Statuscode != 200: " + str(response.status_code)
                        )
                except AssertionError as e:
                    traceback.print_exc()
                response.success()

    def advertiser_send_news_mails_to_all_users(self):
        with self.client.post(
            f"/send-news-mails", cookies=self.advertiser_cookie, catch_response=True
        ) as response:
            if not all_users_gave_consent:
                try:
                    if response.status_code != 404:
                        response.failure(
                            "Statuscode != 404: " + str(response.status_code)
                        )
                    if response.content != b"Access Denied: Data Transfer not allowed.":
                        response.failure(
                            "Consent != "
                            + b"Access Denied: Data Transfer not allowed."
                            + ": "
                            + response.content
                        )
                except AssertionError as e:
                    traceback.print_exc()
                response.success()
            else:
                try:
                    if response.status_code != 200:
                        response.failure(
                            "Statuscode != 200: " + str(response.status_code)
                        )

                except AssertionError as e:
                    traceback.print_exc()
                response.success()

    @task
    def user_task(self):
        self.login()
        self.advertiser_cookie = self.login_as_advertiser()
        self.user_view_blog()
        self.user_view_interests()
        self.advertiser_send_news_mails_to_all_users()


# Function to reset stats after three minutes
def reset_stats_after_interval(environment, interval):
    def reset_stats():
        gevent.sleep(interval)
        print("Resetting stats after interval")
        # Reset stats using the reset_all method
        environment.stats.reset_all()

    gevent.spawn(reset_stats)


# Hook into the test start event to start the timer
@events.test_start.add_listener
def on_test_start(environment, **kwargs):
    print("Test started")
    # Reset stats once after 3 minutes (180 seconds)
    reset_stats_after_interval(environment, 180)


# Hook into the test stop event to indicate test stopped (optional)
@events.test_stop.add_listener
def on_test_stop(environment, **kwargs):
    print("Test stopped")
    environment.process_exit_code = 0
    environment.runner.quit()
    sys.exit(0)
