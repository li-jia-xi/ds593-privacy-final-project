import json
import requests

with open("mongodb_setup/collections/users.json", "r") as f:
    data = f.read()
    users = json.loads(data)


def login(
    username: str,
    password: str,
    consents: list = ["marketing", "view blog", "user management"],
):
    response = requests.post(
        "http://localhost:3000/login",
        json={"username": username, "password": password, "consents": consents},
    )
    assert response.status_code == 200
    return response.cookies


def test_user_view_blog_with_consent():
    for user in users:
        if not "viewblog" in user["username"]:
            continue
        username = user["username"]
        cookies = login(username, user["password"])
        response = requests.get(
            f"http://localhost:3000/blog-posts",
            cookies=cookies,
            json={"username": username},
        )
        assert response.status_code == 200
        assert b"posts_by_interests" in response.content


def test_user_view_blog_without_consent():
    for user in users:
        if "viewblog" in user["username"]:
            continue
        username = user["username"]
        cookies = login(username, user["password"])
        response = requests.get(
            f"http://localhost:3000/blog-posts",
            cookies=cookies,
            json={"username": username},
        )
        assert response.content == b"Access Denied: Data Transfer not allowed."
        assert response.status_code == 404


def test_user_view_interests_with_consent():
    for user in users:
        if not "usermanagement" in user["username"]:
            continue
        username = user["username"]
        cookies = login(username, user["password"])
        response = requests.get(
            f"http://localhost:3000/interests/{username}", cookies=cookies
        )
        assert response.status_code == 200


def test_user_view_interests_without_consent():
    for user in users:
        if "usermanagement" in user["username"]:
            continue
        username = user["username"]
        cookies = login(username, user["password"])
        response = requests.get(
            f"http://localhost:3000/interests/{username}", cookies=cookies
        )
        assert response.content == b"Access Denied: Data Transfer not allowed."
        assert response.status_code == 404


def test_advertiser_send_news_mails_to_all_users():
    username = "google"
    password = "google"
    cookies = login(username, password)
    response = requests.post(f"http://localhost:3000/send-news-mails", cookies=cookies)

    assert response.content == b"Access Denied: Data Transfer not allowed."
    assert response.status_code == 404


def test_advertiser_send_news_mails_to_all_users_with_consent():
    username = "google"
    password = "google"
    cookies = login(username, password)
    for user in users:
        if not "marketing" in user["username"]:
            continue
        response = requests.post(
            f"http://localhost:3000/send-news-mails/{user['username']}",
            cookies=cookies,
        )
        assert response.status_code == 200


def test_advertiser_send_news_mails_to_all_users_without_consent():
    username = "google"
    password = "google"
    cookies = login(username, password)
    for user in users:
        if "marketing" in user["username"]:
            continue
        response = requests.post(
            f"http://localhost:3000/send-news-mails/{user['username']}",
            cookies=cookies,
        )
        assert response.content == b"Access Denied: Data Transfer not allowed."
        assert response.status_code == 404


if __name__ == "__main__":
    # Run the tests
    test_user_view_blog_with_consent()
    test_user_view_blog_without_consent()
    test_user_view_interests_with_consent()
    test_user_view_interests_without_consent()
    test_advertiser_send_news_mails_to_all_users()
    test_advertiser_send_news_mails_to_all_users_with_consent()
    test_advertiser_send_news_mails_to_all_users_without_consent()
