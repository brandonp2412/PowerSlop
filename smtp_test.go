package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"fmt"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSMTPSubmissionOverTLS(t *testing.T) {
	fixture := httptest.NewTLSServer(nil)
	fixture.Close()
	roots := x509.NewCertPool()
	roots.AddCert(fixture.Certificate())
	clientTLS := &tls.Config{ServerName: "127.0.0.1", RootCAs: roots, MinVersion: tls.VersionTLS12}
	serverTLS := &tls.Config{Certificates: fixture.TLS.Certificates, MinVersion: tls.VersionTLS12}
	for _, mode := range []string{"implicit-tls", "starttls"} {
		t.Run(mode, func(t *testing.T) {
			listener, err := net.Listen("tcp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			done := make(chan error, 1)
			go func() {
				conn, err := listener.Accept()
				if err != nil {
					done <- err
					return
				}
				defer conn.Close()
				if err := conn.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
					done <- err
					return
				}
				done <- receiveTestSMTP(conn, serverTLS, mode)
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			message := []byte("From: sender@example.invalid\r\nTo: recipient@example.invalid\r\n\r\nFixture only.\r\n")
			err = submitSMTP(ctx, clientTLS, listener.Addr().(*net.TCPAddr).Port, mode, "fixture", "synthetic",
				"sender@example.invalid", "recipient@example.invalid", message)
			if err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-done:
				if err != nil {
					t.Fatal(err)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
		})
	}
}

func receiveTestSMTP(conn net.Conn, config *tls.Config, mode string) error {
	if mode == "implicit-tls" {
		conn = tls.Server(conn, config)
	}
	in := bufio.NewReader(conn)
	send := func(response string) error {
		_, err := fmt.Fprintf(conn, "%s\r\n", response)
		return err
	}
	expect := func(prefix string) error {
		line, err := in.ReadString('\n')
		if err != nil {
			return err
		}
		if !strings.HasPrefix(line, prefix) {
			return fmt.Errorf("SMTP command did not match %q", prefix)
		}
		return nil
	}
	if err := send("220 localhost test SMTP"); err != nil {
		return err
	}
	if err := expect("EHLO "); err != nil {
		return err
	}
	if mode == "starttls" {
		if err := send("250-localhost\r\n250 STARTTLS"); err != nil {
			return err
		}
		if err := expect("STARTTLS\r\n"); err != nil {
			return err
		}
		if err := send("220 ready"); err != nil {
			return err
		}
		conn = tls.Server(conn, config)
		in = bufio.NewReader(conn)
		if err := expect("EHLO "); err != nil {
			return err
		}
	}
	credentials := base64.StdEncoding.EncodeToString([]byte("\x00fixture\x00synthetic"))
	for _, step := range [][2]string{
		{"250-localhost\r\n250 AUTH PLAIN", "AUTH PLAIN " + credentials + "\r\n"},
		{"235 authenticated", "MAIL FROM:<sender@example.invalid>"},
		{"250 sender accepted", "RCPT TO:<recipient@example.invalid>"},
		{"250 recipient accepted", "DATA\r\n"},
		{"354 end with dot", "From: sender@example.invalid\r\n"},
	} {
		if err := send(step[0]); err != nil {
			return err
		}
		if err := expect(step[1]); err != nil {
			return err
		}
	}
	for _, line := range []string{"To: recipient@example.invalid\r\n", "\r\n", "Fixture only.\r\n", ".\r\n"} {
		if err := expect(line); err != nil {
			return err
		}
	}
	return send("250 queued")
}
