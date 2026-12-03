package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

var errCredentials = errors.New("credential or mail transport operation failed; check private settings and unlocked manager")

type credentialSettings struct {
	Secrets      map[string]map[string]string `json:"secrets"`
	SMTPProfiles map[string]map[string]any    `json:"smtpProfiles"`
}

func loadCredentials(root string) (credentialSettings, error) {
	var settings *credentialSettings
	path := filepath.Join(root, "data", "credentials.json")
	f, err := os.OpenFile(path, os.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK, 0)
	if os.IsNotExist(err) {
		return credentialSettings{}, nil
	}
	if err != nil {
		return credentialSettings{}, errCredentials
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return credentialSettings{}, errCredentials
	}
	decoder := json.NewDecoder(f)
	decoder.DisallowUnknownFields()
	var extra any
	if decoder.Decode(&settings) != nil || settings == nil || decoder.Decode(&extra) != io.EOF {
		return credentialSettings{}, errCredentials
	}
	return *settings, nil
}

var envName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

var smtpHost = regexp.MustCompile(`^[A-Za-z0-9.-]+$`)

func (s credentialSettings) resolve(ctx context.Context, value any) (any, error) {
	switch value := value.(type) {
	case map[string]any:
		if ref, ok := value["secretRef"]; ok {
			name, ok := ref.(string)
			if !ok || len(value) != 1 {
				return nil, errCredentials
			}
			return resolveSecret(ctx, s.Secrets[name])
		}
		for key, item := range value {
			resolved, err := s.resolve(ctx, item)
			if err != nil {
				return nil, err
			}
			value[key] = resolved
		}
	case []any:
		for i, item := range value {
			resolved, err := s.resolve(ctx, item)
			if err != nil {
				return nil, err
			}
			value[i] = resolved
		}
	}
	return value, nil
}

func resolveSecret(ctx context.Context, spec map[string]string) (string, error) {
	var value string
	if spec["provider"] == "env" {
		if len(spec) != 2 || !envName.MatchString(spec["name"]) {
			return "", errCredentials
		}
		value = os.Getenv(spec["name"])
	} else {
		item, field := spec["item"], spec["field"]
		if len(spec) != 3 || item == "" || strings.HasPrefix(item, "-") || strings.ContainsAny(item, "\r\n\x00") ||
			(field != "username" && field != "password" && field != "notes") {
			return "", errCredentials
		}
		var argv []string
		switch spec["provider"] {
		case "aliasvault":
			argv = []string{"avc", "get", "--field", field, item}
		case "bitwarden":
			argv = []string{"bw", "get", field, item}
		case "rbw":
			if field != "password" {
				return "", errCredentials
			}
			argv = []string{"rbw", "get", item}
		case "1password":
			argv = []string{"op", "item", "get", item, "--fields", "label=" + field, "--reveal"}
		default:
			return "", errCredentials
		}
		ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		out, err := exec.CommandContext(ctx, argv[0], argv[1:]...).Output()
		if err != nil {
			return "", errCredentials
		}
		value = strings.TrimRight(string(out), "\r\n")
	}
	if strings.TrimSpace(value) == "" || strings.ContainsRune(value, 0) {
		return "", errCredentials
	}
	return value, nil
}

func mailTransport(ctx context.Context, root, account, recipient string, message []byte, checkOnly bool) error {
	if account == "" || strings.ContainsAny(account, "\r\n\x00") || (!checkOnly && !validMailbox(recipient)) {
		return errCredentials
	}
	settings, err := loadCredentials(root)
	if err != nil {
		return err
	}
	raw, exists := settings.SMTPProfiles[account]
	if !exists {
		args := []string{"--account=" + account, "--tls=on", "--tls-certcheck=on"}
		if checkOnly {
			args = append(args, "--pretend", "--", "nobody@example.invalid")
			message = []byte("From: nobody@example.invalid\r\nTo: nobody@example.invalid\r\nSubject: Configuration check\r\n\r\nTest\r\n")
		} else {
			args = append(args, "--", recipient)
		}
		ctx, cancel := context.WithTimeout(ctx, 40*time.Second)
		defer cancel()
		command := exec.CommandContext(ctx, "msmtp", args...)
		command.Stdin = bytes.NewReader(message)
		if command.Run() != nil {
			return errCredentials
		}
		return nil
	}
	if len(raw) != 6 {
		return errCredentials
	}
	if _, err = settings.resolve(ctx, raw); err != nil {
		return err
	}
	host, _ := raw["host"].(string)
	port, _ := raw["port"].(float64)
	security, _ := raw["security"].(string)
	user, _ := raw["username"].(string)
	from, _ := raw["from"].(string)
	password, _ := raw["password"].(string)
	if !smtpHost.MatchString(host) || port < 1 || port > 65535 || port != float64(int(port)) ||
		(security != "implicit-tls" && security != "starttls") || user == "" || password == "" ||
		strings.ContainsAny(user+password, "\r\n\x00") || !validMailbox(from) {
		return errCredentials
	}
	if checkOnly {
		return nil
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(message))
	if err != nil || len(parsed.Header["From"]) != 1 || len(parsed.Header["To"]) != 1 ||
		parsed.Header.Get("From") != from || parsed.Header.Get("To") != recipient {
		return errCredentials
	}
	if err := submitSMTP(ctx, &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}, int(port), security, user, password, from, recipient, message); err != nil {
		return errCredentials
	}
	return nil
}

func submitSMTP(ctx context.Context, tlsConfig *tls.Config, port int, security, user, password, from, to string, message []byte) error {
	host := tlsConfig.ServerName
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err = conn.SetDeadline(deadline); err != nil {
		return err
	}
	if security == "implicit-tls" {
		conn = tls.Client(conn, tlsConfig)
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer client.Close()
	if security == "starttls" {
		if err = client.StartTLS(tlsConfig); err != nil {
			return err
		}
	}
	_, methods := client.Extension("AUTH")
	if err = client.Auth(smtpAuthentication(methods, host, user, password)); err != nil {
		return err
	}
	if err = client.Mail(from); err != nil {
		return err
	}
	if err = client.Rcpt(to); err != nil {
		return err
	}
	writer, err := client.Data()
	if err != nil {
		return err
	}
	if _, err = writer.Write(message); err != nil {
		return err
	}
	return writer.Close()
}

func smtpAuthentication(methods, host, user, password string) smtp.Auth {
	available := strings.Fields(strings.ToUpper(methods))
	if slices.Contains(available, "CRAM-MD5") {
		return smtp.CRAMMD5Auth(user, password)
	}
	if !slices.Contains(available, "PLAIN") && slices.Contains(available, "LOGIN") {
		return smtpLogin{host, user, password}
	}
	return smtp.PlainAuth("", user, password, host)
}

type smtpLogin struct{ host, user, password string }

func (a smtpLogin) Start(server *smtp.ServerInfo) (string, []byte, error) {
	if !server.TLS || server.Name != a.host {
		return "", nil, errCredentials
	}
	return "LOGIN", nil, nil
}

func (a smtpLogin) Next(challenge []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	switch strings.TrimSuffix(strings.ToLower(strings.TrimSpace(string(challenge))), ":") {
	case "username":
		return []byte(a.user), nil
	case "password":
		return []byte(a.password), nil
	default:
		return nil, errCredentials
	}
}

func runCredentials(root string, args []string) error {
	if len(args) == 0 {
		return errCredentials
	}
	flags := flag.NewFlagSet("credentials "+args[0], flag.ContinueOnError)
	configRoot := flags.String("root", root, "configuration root")
	account := flags.String("account", "", "SMTP account")
	recipient := flags.String("recipient", "", "mail recipient")
	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 {
		return errCredentials
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	switch args[0] {
	case "resolve":
		if _, err := unix.IoctlGetTermios(int(os.Stdout.Fd()), unix.TCGETS); err == nil {
			return errCredentials
		}
		var value any
		decoder := json.NewDecoder(os.Stdin)
		var extra any
		if decoder.Decode(&value) != nil || decoder.Decode(&extra) != io.EOF {
			return errCredentials
		}
		settings, err := loadCredentials(*configRoot)
		if err != nil {
			return err
		}
		value, err = settings.resolve(ctx, value)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(value)
	case "check-smtp":
		return mailTransport(ctx, *configRoot, *account, "", nil, true)
	case "send":
		message, err := io.ReadAll(os.Stdin)
		if err != nil {
			return err
		}
		return mailTransport(ctx, *configRoot, *account, *recipient, message, false)
	default:
		return errCredentials
	}
}
