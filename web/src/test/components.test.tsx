import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, Input, StatusBadge, Button } from '../components/ui/index.ts';
import { PaymentSummary } from '../features/payments/PaymentSummary.tsx';

describe('accessible form fields', () => {
  it('links the label, hint and error to the input', () => {
    render(
      <Field label="CNIC number" hint="13 digits" error="Enter all 13 digits.">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText('CNIC number');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('13 digits Enter all 13 digits.');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter all 13 digits.');
  });

  it('is not marked invalid without an error', () => {
    render(<Field label="Email"><Input /></Field>);
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid');
  });
});

describe('status badges', () => {
  it('always shows a text label, never colour alone', () => {
    render(<StatusBadge status="approved" />);
    expect(screen.getByText('Fee due')).toBeInTheDocument();
  });
});

describe('buttons', () => {
  it('blocks clicks and announces busy while loading', async () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Pay</Button>);
    const button = screen.getByRole('button', { name: 'Pay' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('payment summary', () => {
  it('shows the total in rupees and ETH before any wallet prompt', () => {
    render(<PaymentSummary lines={[{ label: 'Registration fee', pkr: 5000, wei: 5_000_000_000_000_000n }]} />);
    expect(screen.getByText('Registration fee')).toBeInTheDocument();
    expect(screen.getByText('0.005 test ETH')).toBeInTheDocument();
    expect(screen.getAllByText(/PKR\s5,000/)).toHaveLength(2);
  });
});
