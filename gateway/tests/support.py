"""Puts gateway/ on the path so the tests import tiinygate however they are run."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
