import { useState } from "react";
import { useHostConnection, useIms } from "@adobe/aio-commerce-lib-admin-ui/web";
import {
  Button, ButtonGroup, Cell, Column, Content, Form, Heading, InlineAlert, ProgressCircle,
  Row, TableBody, TableHeader, TableView, TextField,
} from "@react-spectrum/s2";

import { fetchHistory, isValidCustomerId, type HistoryResult } from "#web/lib/history-client.ts";

const COLUMNS = [
  { id: "event_at", name: "Customer created (UTC)" },
  { id: "status", name: "Status" },
  { id: "capture_id", name: "Capture ID" },
  { id: "error_category", name: "Error category" },
  { id: "completed_at", name: "Completed (UTC)" },
] as const;

/** Read-only welcome-delivery history for one customer. Shows no names, emails or payloads. */
export function MainPage() {
  const ims = useIms();
  const host = useHostConnection();
  const [customerId, setCustomerId] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<HistoryResult | null>(null);

  const invalid = customerId !== "" && !isValidCustomerId(customerId);

  async function search() {
    if (ims.error) {
      setResult({ kind: "error", message: "Admin sign-in is not available. Reload the page." });
      return;
    }
    setLoading(true);
    setResult(await fetchHistory(customerId, ims.data));
    setLoading(false);
  }

  return (
    <main style={{ padding: 24, display: "grid", gap: 16, maxWidth: 960 }}>
      <Heading level={1}>Welcome Delivery History</Heading>
      <Form onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <TextField
          label="Customer ID"
          description="The numeric customer entity ID from Customers > All Customers."
          value={customerId}
          onChange={setCustomerId}
          isInvalid={invalid}
          errorMessage="Enter a positive whole number."
          inputMode="numeric"
        />
        <ButtonGroup>
          <Button type="submit" variant="accent" isDisabled={invalid || customerId === "" || loading}>Show history</Button>
          {host.actions && <Button variant="secondary" onPress={() => void host.actions.close()}>Close</Button>}
        </ButtonGroup>
      </Form>

      {loading && <ProgressCircle aria-label="Loading history" isIndeterminate />}

      {!loading && result?.kind === "error" && (
        <InlineAlert variant="negative">
          <Heading>Could not load history</Heading>
          <Content>{result.message}</Content>
        </InlineAlert>
      )}

      {!loading && result?.kind === "empty" && (
        <InlineAlert variant="informative">
          <Heading>No attempts yet</Heading>
          <Content>No welcome notification has been attempted for this customer.</Content>
        </InlineAlert>
      )}

      {!loading && result?.kind === "attempts" && (
        <TableView aria-label="Welcome delivery attempts, newest first">
          <TableHeader columns={COLUMNS}>
            {(column) => <Column id={column.id} isRowHeader={column.id === "event_at"}>{column.name}</Column>}
          </TableHeader>
          <TableBody items={result.attempts.map((a, i) => ({ ...a, id: a.attempt_id ?? String(i) }))}>
            {(item) => (
              <Row id={item.id} columns={COLUMNS}>
                {(column) => <Cell>{item[column.id] ?? "—"}</Cell>}
              </Row>
            )}
          </TableBody>
        </TableView>
      )}
    </main>
  );
}
