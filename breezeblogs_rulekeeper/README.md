# RuleKeeper

This folder contains everything to needed to run our experiments for the RuleKeeper framework

## Prerequisite

Our evaluation is dockerized and therefore requires `docker` and `docker compose` to be installed.
Additionally, our performance evaluation is done with the help of [locust](https://locust.io/)

For docker, please follow the steps in this [tutorial](https://docs.docker.com/compose/install/linux/#install-using-the-repository) to set up docker for your system.
Locust requires `pip` to be installed, so please use this [tutorial](https://pip.pypa.io/en/stable/installation/) to set up pip for your system and then run
`pip install locust`

## Running the experiments

Our evaluation is dockerized and therefore requires `docker` and `docker compose` to be installed.

With docker set up, running `./artifact_eval.sh` open a TUI to execute 4 different scenarios:

1. Run GDPR tests
2. Run Overhead-Evaluation with Framework
3. Run Overhead-Evaluation without Framework
4. Run all

The results of our experiments can be found in `../eval_data_from_paper`

## Original Source

The original repository including the source code can be found [here](https://github.com/mafsbaptista/rulekeeper).
For our runtime evaluation, we changed the codebase to not show a cookie banner in order to be able to access an endpoint.
