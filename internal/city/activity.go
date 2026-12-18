package city

import (
	"regexp"
	"strings"
)

// ActivityFor names what an agent is doing from the tool it is using right
// now: one of the Act* verbs. tool is the tool's name (Read, Edit, Bash, …);
// input is the tool's input as Orca previews it (for Bash, the command),
// read here on the reporting machine only to tell tests and reviews from
// other commands. Neither leaves the machine: only the verb does.
func ActivityFor(tool, input string) string {
	t := strings.ToLower(tool)
	if i := strings.LastIndex(t, "__"); i >= 0 { // mcp__server__tool
		t = t[i+2:]
	}
	switch t {
	case "":
		return ""
	case "read", "grep", "glob", "ls", "webfetch", "websearch", "notebookread", "toolsearch", "view":
		return ActReading
	case "edit", "multiedit", "write", "notebookedit", "apply_patch", "str_replace", "create":
		return ActEditing
	case "sendmessage", "askuserquestion", "reply", "send", "post":
		return ActTalking
	case "reportfindings":
		return ActReviewing
	case "agent", "task", "workflow":
		return ActTalking
	case "bash", "shell", "exec", "exec_command", "powershell", "monitor":
		return commandActivity(input)
	}
	switch {
	case strings.Contains(t, "read") || strings.Contains(t, "search") || strings.Contains(t, "list") || strings.Contains(t, "get"):
		return ActReading
	case strings.Contains(t, "edit") || strings.Contains(t, "write") || strings.Contains(t, "update") || strings.Contains(t, "create"):
		return ActEditing
	case strings.Contains(t, "message") || strings.Contains(t, "comment") || strings.Contains(t, "post") || strings.Contains(t, "send"):
		return ActTalking
	}
	return ActRunning
}

var (
	testCmd   = regexp.MustCompile(`(^|[\s;&|(/])(go test|pnpm( -C \S+)? (e2e|test)|npm (run )?test|yarn test|pytest|vitest|jest|playwright|xcodebuild test|cargo test|make (test|check|e2e)|swift test|rspec|phpunit|tox|gradle test)\b`)
	reviewCmd = regexp.MustCompile(`(^|[\s;&|(/])(git (diff|log|show|blame)|gh pr (diff|view|review|checks)|agent-gh pr (diff|view|review))\b`)
	talkCmd   = regexp.MustCompile(`\b(orca\}?"? (orchestration (send|ask|reply)|bot reply|slack post|agent send)|gh (pr|issue) comment)\b`)
	readCmd   = regexp.MustCompile(`^\s*(cat|head|tail|less|sed -n|grep|rg|find|ls|wc|jq|tree)\b`)
)

func commandActivity(cmd string) string {
	switch {
	case testCmd.MatchString(cmd):
		return ActTesting
	case talkCmd.MatchString(cmd):
		return ActTalking
	case reviewCmd.MatchString(cmd):
		return ActReviewing
	case readCmd.MatchString(cmd):
		return ActReading
	}
	return ActRunning
}
