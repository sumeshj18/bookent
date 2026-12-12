import {
  CURRENCY_CODE,
  PAYMENT_METHOD,
  TRANSACTION_DIRECTION,
  TRANSACTION_REASON,
  TRANSACTION_STATUS,
  TRANSACTION_TYPE,
} from "../../../../../utility/constants/constants.js";

export const buildTransactionPayload = (order, capture, event) => {
  const currency =
    capture.amount?.currency_code ||
    capture.amount?.currencyCode ||
    CURRENCY_CODE.USD;

  const breakdown =
    capture.seller_receivable_breakdown || capture.sellerReceivableBreakdown;

  const feeObj = breakdown?.paypal_fee || breakdown?.paypalFee;
  const netObj = breakdown?.net_amount || breakdown?.netAmount;

  return {
    order_id: order._id,
    paymentMethod: PAYMENT_METHOD.PAYPAL,
    paypal_capture_id: capture.id,
    type: TRANSACTION_TYPE.SALE,
    status: TRANSACTION_STATUS.COMPLETED,
    transaction_direction: TRANSACTION_DIRECTION.CREDIT,

    amount: {
      value: Number(capture.amount.value),
      currency,
    },

    transaction_fees: {
      value: Number(
        capture.seller_receivable_breakdown?.paypal_fee?.value || 0
      ),
      currency:
        feeObj?.currency_code || feeObj?.currencyCode || CURRENCY_CODE.USD,
    },

    net_amount: {
      value: Number(
        capture.seller_receivable_breakdown?.net_amount?.value ||
          capture.amount.value
      ),
      currency: netObj?.currency_code || netObj?.currencyCode || currency,
    },

    wallet_id: null,

    initiated_by: order.userId,

    reason: TRANSACTION_REASON.BOOKING_PAYMENT,

    receiver_model: null,
    receiver_id: null,

    processor_response: capture,
    metadata: event
      ? {
          paypal_event_id: event.id,
          paypal_event_type: event.event_type,
        }
      : {
          source: "capture_api",
        },
  };
};
