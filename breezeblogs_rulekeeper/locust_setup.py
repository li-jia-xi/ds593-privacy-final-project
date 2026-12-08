import base64
import json
import sys
from time import sleep
import uuid
import gevent
import requests
from locust import HttpUser, task, events
import urllib
import logging
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)


class User(HttpUser):
    host = "http://localhost:3001"
    first_start = True

    # def on_start(self):
    #    self.username = f"user_{str(uuid.uuid4())}"
    #    self.password = "password"
    #    self.consents = ["marketing", "view blog", "view interests"]
    #    self.email = self.username + "@test.com"
    #    self.interests = ["Travel"]
    #    self.uuid = ""
    #    self.register()
    #    self.give_consents()

    def give_consents(self):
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
                sleep(10)
                purposes.append(consent)
                logging.info(response.content)
                if response.status_code != 200:
                    response.failure("Statuscode != 200: " + str(response.status_code))
                response.success()
        self.client.cookies = requests.cookies.RequestsCookieJar()

    def register(self):
        with self.client.post(
            "http://localhost:3001/register",
            json={
                "username": self.username,
                "password": self.password,
                "interests": self.interests,
                "email": self.email,
                "consents": self.consents,
            },
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure("Statuscode != 200: " + str(response.status_code))

    def login(self):
        self.client.cookies = requests.cookies.RequestsCookieJar()
        with self.client.post(
            "http://localhost:3001/login",
            json={
                "username": self.username,
                "password": self.password,
                "uuid": self.uuid,
            },
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure("Statuscode != 200: " + str(response.status_code))

    @task
    def user_task(self):
        for _ in range(3):
            self.username = f"user_{str(uuid.uuid4())}"
            self.password = "password"
            self.consents = ["marketing", "view blog", "view interests"]
            self.email = self.username + "@test.com"
            self.interests = ["Travel"]
            self.uuid = ""
            self.register()
        self.give_consents()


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
