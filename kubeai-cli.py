#!/usr/bin/env python3
import sys
import json
import urllib.request
import urllib.error
# Enables line-editing and history in input() if running interactively
if sys.stdin.isatty():
    try:
        import readline
    except ImportError:
        pass

BRIDGE_URL = "http://localhost:8088"
TOKEN = "dev-token-swap-me"

# Colors
C_GREEN = "\033[92m"
C_RED = "\033[91m"
C_YELLOW = "\033[93m"
C_BLUE = "\033[94m"
C_BOLD = "\033[1m"
C_RESET = "\033[0m"

def api_post(endpoint, payload):
    url = f"{BRIDGE_URL}{endpoint}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-KubeAI-Token": TOKEN
        }
    )
    try:
        with urllib.request.urlopen(req) as response:
            return json.loads(response.read().decode("utf-8")), 200
    except urllib.error.HTTPError as e:
        try:
            err_body = json.loads(e.read().decode("utf-8"))
            detail = err_body.get("detail", str(e))
        except Exception:
            detail = str(e)
        return {"detail": detail}, e.code
    except Exception as e:
        return {"detail": f"Connection failed: {e}"}, 500

def main():
    print(f"{C_BOLD}{C_BLUE}=== KubeAI Operator CLI Dashboard ==={C_RESET}")
    print(f"Connected to AI Bridge: {BRIDGE_URL}")
    print("Type your request in plain English. Type 'exit' or 'quit' to end.\n")

    while True:
        try:
            user_input = input(f"{C_BOLD}kubeai>{C_RESET} ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\nGoodbye!")
            break

        if not user_input:
            continue
        if user_input.lower() in ("exit", "quit"):
            print("Goodbye!")
            break

        # Step 1: Suggestion / Translation
        print(f"Translating & validating...")
        res, code = api_post("/suggest", {"input": user_input})
        if code != 200:
            print(f"{C_RED}Error: {res.get('detail')}{C_RESET}\n")
            continue

        if not res.get("allowed"):
            print(f"{C_RED}✗ GUARDRAIL BLOCKED (Confidence: {int(res.get('confidence', 0)*100)}%){C_RESET}")
            print(f"Reason: {', '.join(res.get('reasons', []))}")
            print(f"Explanation: {res.get('explanation')}\n")
            continue

        # Step 2: Confirm suggestion
        command = res.get("command")
        explanation = res.get("explanation")
        confidence = int(res.get("confidence", 0)*100)

        print(f"{C_GREEN}✓ GUARDRAIL ALLOWED (Confidence: {confidence}%){C_RESET}")
        print(f"Explanation: {explanation}")
        print(f"\n{C_BOLD}Suggested Command:{C_RESET} {C_BLUE}{command}{C_RESET}\n")

        confirm = input("Do you want to execute this command? (y/N): ").strip().lower()
        if confirm != "y":
            print("Cancelled.\n")
            continue

        # Step 3: Confirm endpoints sequence
        print("Getting confirmation token...")
        c_res, c_code = api_post("/confirm", {"command": command})
        if c_code != 200:
            print(f"{C_RED}Confirmation failed: {c_res.get('detail')}{C_RESET}\n")
            continue

        conf_token = c_res.get("confirmation_token")
        exec_cmd = c_res.get("executable_command")

        # Step 4: Execute
        print("Executing command...")
        e_res, e_code = api_post("/execute", {
            "command": exec_cmd,
            "confirmation_token": conf_token
        })

        if e_code != 200:
            print(f"{C_RED}Execution API error: {e_res.get('detail')}{C_RESET}\n")
            continue

        # Show run outputs
        exit_code = e_res.get("exit_code", 0)
        stdout = e_res.get("stdout", "").strip()
        stderr = e_res.get("stderr", "").strip()

        if exit_code == 0:
            print(f"\n{C_GREEN}Exit Code: 0 (Success){C_RESET}")
            if stdout:
                print(f"--- STDOUT ---\n{stdout}")
        else:
            print(f"\n{C_RED}Exit Code: {exit_code} (Failed){C_RESET}")
            if stdout:
                print(f"--- STDOUT ---\n{stdout}")
            if stderr:
                print(f"--- STDERR ---\n{stderr}")
        print()

if __name__ == "__main__":
    main()
