"""The harness of `fabric open`: one JSON request a line on stdin, one JSON reply a line on stdout.

It opens no port. Usage: python3 main.py PROJECT_FOLDER
"""
import sys

if sys.version_info < (3, 10):
    sys.exit("The team of agents needs Python 3.10 or newer.")

import os

from controller import serve

if __name__ == "__main__":
    os.umask(0o077)  # what the agents remember is for this user only
    serve(sys.argv[1], sys.stdin.buffer, sys.stdout.buffer)
    os._exit(0)  # do not wait for a model that is still answering; the job's lease runs out
